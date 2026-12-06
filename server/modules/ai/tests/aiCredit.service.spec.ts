// modules/ai/tests/aiCredit.service.spec.ts
// AiCreditService against an in-memory repository that enforces the same rules
// as the SQL: applyDelta never takes a balance below zero (or nothing happens),
// and spend takes at most what is left. The service must rely on those guards
// alone — never read-then-write — which is what keeps parallel requests from
// overspending. The SQL itself needs a real database to exercise; unwrapRows
// (the pg result shape) is covered here.
import { AiCreditService } from "../services/aiCredit.service";
import { unwrapRows, type CreditMove } from "../repositories/aiCredit.repository";
import { AiRequestError } from "../domain/aiErrors";
import { formatTokens } from "../domain/credits";
import { PlanLimitsService } from "../../subscription/services/planLimits.service";

const { actorFor } = require("../../../test/actors");

const admin = actorFor("admin", { id: "admin-1", organizationId: "org-1" });
const user = actorFor("user", { id: "user-1", organizationId: "org-1" });

function memoryRepo(initial: Record<string, number> = {}, metered = true) {
  const balances = new Map(Object.entries(initial));
  const ledger: (CreditMove & { balanceAfter: number; hidden?: boolean })[] = [];
  const audits: unknown[] = [];
  return {
    balances,
    ledger,
    audits,
    metered,
    members: new Set(["user-1", "admin-1"]),
    async applyDelta(move: CreditMove, audit: unknown = null) {
      // Yield first, so parallel callers genuinely interleave.
      await Promise.resolve();
      const next = (balances.get(move.userId) ?? 0) + move.delta;
      if (next < 0) return null;
      balances.set(move.userId, next);
      ledger.push({ ...move, balanceAfter: next });
      if (audit) audits.push(audit);
      return next;
    },
    async spend(move: Omit<CreditMove, "delta" | "type"> & { tokens: number }) {
      await Promise.resolve();
      const before = balances.get(move.userId) ?? 0;
      const taken = Math.min(Math.max(0, Math.floor(move.tokens)), before);
      if (taken <= 0) return 0;
      balances.set(move.userId, before - taken);
      ledger.push({ ...move, type: "usage", delta: -taken, balanceAfter: before - taken });
      return taken;
    },
    async balanceOf(userId: string) {
      return balances.get(userId) ?? 0;
    },
    async isMetered() {
      return this.metered;
    },
    async saveMetered(_org: string, value: boolean, _by: string, audit: unknown) {
      this.metered = value;
      audits.push(audit);
      return value;
    },
    async summary() {
      const total = [...balances.values()].reduce((a, b) => a + b, 0);
      return {
        totalBalance: total,
        usedThisMonth: ledger.filter((l) => l.type === "usage").reduce((a, l) => a - l.delta, 0),
        givenThisMonth: ledger.filter((l) => l.type === "grant").reduce((a, l) => a + l.delta, 0),
      };
    },
    async isMemberOf(userId: string) {
      return this.members.has(userId);
    },
    async history(userId: string) {
      const rows = ledger.filter((l) => l.userId === userId && !l.hidden);
      return { rows, total: rows.length };
    },
    async hideHistory(userId: string, dryRun: boolean) {
      const rows = ledger.filter((l) => l.userId === userId && !l.hidden);
      if (!dryRun) rows.forEach((r) => (r.hidden = true));
      return rows.length;
    },
    async listAccounts() {
      return { rows: [], total: 0 };
    },
  };
}

function setup(initial: Record<string, number> = {}, metered = true) {
  const repo = memoryRepo(initial, metered);
  const activity = { buildEntry: jest.fn((_a: unknown, o: object) => ({ ...o })) };
  return { repo, activity, service: new AiCreditService(repo as any, activity) };
}

describe("AiCreditService.charge", () => {
  it("charges nothing when the organisation doesn't meter AI use", async () => {
    const { service, repo } = setup({ "user-1": 5000 }, false);
    expect(await service.charge(user, "feature_request_draft", {})).toBeNull();
    expect(repo.ledger).toHaveLength(0);
  });

  it("lets a request start, and takes the tokens it really used when settled", async () => {
    const { service, repo } = setup({ "user-1": 5000 });
    const charge = await service.charge(user, "feature_request_draft", { projectId: "p-1" });
    expect(repo.balances.get("user-1")).toBe(5000); // nothing is taken up front
    expect(await charge!.settle(1800)).toBe(1800);
    expect(repo.balances.get("user-1")).toBe(3200);
    expect(repo.ledger[0]).toMatchObject({ type: "usage", delta: -1800, feature: "feature_request_draft", projectId: "p-1", balanceAfter: 3200 });
  });

  it("refuses with 402 no_credits when the balance is empty", async () => {
    const { service, repo } = setup({ "user-1": 0 });
    const err = await service.charge(user, "feature_request_draft", {}).catch((e) => e);
    expect(err).toBeInstanceOf(AiRequestError);
    expect(err).toMatchObject({ statusCode: 402, reason: "no_credits" });
    expect(err.message).toContain("out of AI tokens");
    expect(repo.ledger).toHaveLength(0);
  });

  it("treats a user who never had tokens as having none", async () => {
    const { service } = setup({});
    await expect(service.charge(user, "feature_request_draft", {})).rejects.toMatchObject({ reason: "no_credits" });
  });

  it("runs on an empty balance with allowEmpty, taking nothing", async () => {
    const { service, repo } = setup({ "user-1": 0 });
    const charge = await service.charge(user, "customer_report_draft", { allowEmpty: true });
    expect(charge).not.toBeNull();
    expect(await charge!.settle(1200)).toBe(0);
    expect(repo.balances.get("user-1")).toBe(0);
    expect(repo.ledger).toHaveLength(0);
  });

  it("takes only what is left when a request used more than the balance", async () => {
    const { service, repo } = setup({ "user-1": 500 });
    const charge = await service.charge(user, "feature_request_draft", {});
    expect(await charge!.settle(1800)).toBe(500);
    expect(repo.balances.get("user-1")).toBe(0);
    expect(repo.ledger[0]).toMatchObject({ delta: -500, balanceAfter: 0 });
  });

  it("can't take a balance below zero when requests run in parallel", async () => {
    const { service, repo } = setup({ "user-1": 1000 });
    const charges = await Promise.all([1, 2, 3].map(() => service.charge(user, "feature_request_draft", {})));
    const taken = await Promise.all(charges.map((c) => c!.settle(600)));
    expect(taken.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(repo.balances.get("user-1")).toBe(0);
  });

  it("settles once, however many times it is called", async () => {
    const { service, repo } = setup({ "user-1": 5000 });
    const charge = await service.charge(user, "feature_request_draft", {});
    await charge!.settle(700);
    await charge!.settle(700);
    expect(repo.balances.get("user-1")).toBe(4300);
    expect(repo.ledger).toHaveLength(1);
  });

  it("writes nothing for a request that used no tokens", async () => {
    const { service, repo } = setup({ "user-1": 5000 });
    const charge = await service.charge(user, "feature_request_draft", {});
    expect(await charge!.settle(0)).toBe(0);
    expect(repo.ledger).toHaveLength(0);
  });

  it("swallows and logs a failure to take the tokens", async () => {
    const { service, repo } = setup({ "user-1": 5000 });
    const charge = await service.charge(user, "feature_request_draft", {});
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    repo.spend = jest.fn().mockRejectedValue(new Error("db down"));
    await expect(charge!.settle(700)).resolves.toBe(0);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("AiCreditService.statusFor", () => {
  it("is null when the organisation doesn't meter AI use", async () => {
    const { service } = setup({ "user-1": 5000 }, false);
    expect(await service.statusFor(user)).toBeNull();
  });

  it("reports the balance", async () => {
    const { service } = setup({ "user-1": 5000 });
    expect(await service.statusFor(user)).toEqual({ balance: 5000 });
    expect(await service.statusFor(actorFor("user", { id: "user-2", organizationId: "org-1" }))).toEqual({ balance: 0 });
  });
});

describe("AiCreditService.grant", () => {
  it("tops up and audits in the same move", async () => {
    const { service, repo } = setup({ "user-1": 1000 });
    expect(await service.grant(admin, { userId: "user-1", amount: 1_000_000, note: "  Q3 allowance " })).toEqual({
      userId: "user-1",
      balance: 1_001_000,
    });
    expect(repo.ledger[0]).toMatchObject({ type: "grant", delta: 1_000_000, note: "Q3 allowance", actorId: "admin-1" });
    expect(repo.audits[0]).toMatchObject({ action: "ai_credits.granted", entityId: "user-1", summary: "Gave 1,000,000 tokens for AI" });
  });

  it("has no plan cap: any amount, as often as the admin likes", async () => {
    // AI runs on the organisation's own key, so what it gives out is its own call.
    const assertCanAdd = jest.spyOn(PlanLimitsService.Instance, "assertCanAdd").mockRejectedValue(new Error("over the plan"));
    try {
      const { service } = setup();
      await service.grant(admin, { userId: "user-1", amount: 10_000_000 });
      await expect(service.grant(admin, { userId: "user-1", amount: 10_000_000 })).resolves.toMatchObject({ balance: 20_000_000 });
      expect(assertCanAdd).not.toHaveBeenCalled();
    } finally {
      assertCanAdd.mockRestore();
    }
  });

  it("corrects downward, but never below zero", async () => {
    const { service, repo } = setup({ "user-1": 4000 });
    expect(await service.grant(admin, { userId: "user-1", amount: -3000 })).toMatchObject({ balance: 1000 });
    expect(repo.ledger[0].type).toBe("adjustment");
    const err = await service.grant(admin, { userId: "user-1", amount: -2000 }).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 422 });
    expect(repo.balances.get("user-1")).toBe(1000);
  });

  it("only gives tokens to people on the admin's team", async () => {
    const { service } = setup();
    await expect(service.grant(admin, { userId: "stranger", amount: 5000 })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("is only for holders of ai.managecredits", async () => {
    const { service } = setup();
    await expect(service.grant(user, { userId: "user-1", amount: 5000 })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.setMetering(user, true)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.metering(user)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("AiCreditService.summary", () => {
  it("adds up what is left and what moved, for holders of ai.managecredits", async () => {
    const { service } = setup({ "user-1": 5000, "user-2": 2500 });
    await (await service.charge(user, "feature_request_draft", {}))!.settle(1200);
    await service.grant(admin, { userId: "user-1", amount: 4000 });
    expect(await service.summary(admin)).toEqual({ metered: true, totalBalance: 10300, usedThisMonth: 1200, givenThisMonth: 4000 });
  });

  it("is refused for anyone without ai.managecredits", async () => {
    const { service } = setup();
    await expect(service.summary(user)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("AiCreditService — metering and history", () => {
  it("switches metering on and off, and audits the change", async () => {
    const { service, repo } = setup({}, false);
    expect(await service.metering(admin)).toEqual({ metered: false });
    expect(await service.setMetering(admin, true)).toEqual({ metered: true });
    expect(repo.metered).toBe(true);
    expect(repo.audits[0]).toMatchObject({ action: "ai_credits.metering_changed", metadata: { metered: true } });
    expect(await service.setMetering(admin, false)).toEqual({ metered: false });
    expect(repo.metered).toBe(false);
  });

  it("hides history without touching the balance, with a dry-run count", async () => {
    const { service, repo } = setup({ "user-1": 5000 });
    await (await service.charge(user, "feature_request_draft", {}))!.settle(1000);
    await (await service.charge(user, "feature_request_draft", {}))!.settle(1000);

    expect(await service.clearHistory(user, true)).toEqual({ count: 2 });
    expect(repo.ledger.every((l) => !l.hidden)).toBe(true);

    expect(await service.clearHistory(user, false)).toEqual({ count: 2 });
    expect(repo.ledger).toHaveLength(2); // still in the ledger
    expect(repo.balances.get("user-1")).toBe(3000);
    const mine = await service.mine(user, { page: 1, limit: 20 });
    expect(mine.data).toMatchObject({ metered: true, balance: 3000, history: [] });
  });
});

describe("token helpers", () => {
  it("unwraps the pg UPDATE … RETURNING shape and plain rows alike", () => {
    expect(unwrapRows([[{ balance: 3 }], 1])).toEqual([{ balance: 3 }]);
    expect(unwrapRows([[], 0])).toEqual([]);
    expect(unwrapRows([{ balance: 3 }])).toEqual([{ balance: 3 }]);
    expect(unwrapRows(undefined)).toEqual([]);
  });

  it("formats token counts", () => {
    expect(formatTokens(1)).toBe("1 token");
    expect(formatTokens(3)).toBe("3 tokens");
    expect(formatTokens(1_000_000)).toBe("1,000,000 tokens");
  });
});
