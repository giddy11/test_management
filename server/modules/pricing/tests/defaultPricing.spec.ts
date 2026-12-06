// modules/pricing/tests/defaultPricing.spec.ts
// Saved pricing is brought up to the current shape on every read. The plans no
// longer cap the AI tokens an organisation gives out (it runs on its own key),
// so a "tokens each month" row that was saved earlier has to disappear without
// breaking the pricing page or its next save.
import { DEFAULT_BENEFIT_LIST, DEFAULT_PRICING, normalisePricing } from "../domain/defaultPricing";

const staleLimitRow = {
  id: "ai-credits",
  label: "AI tokens each month",
  feature: null,
  limit: "ai_credits_monthly",
  unlimitedLabel: "Unlimited AI tokens",
};

function saved(benefits: unknown[], benefitIds: string[]) {
  return {
    ...DEFAULT_PRICING,
    benefits,
    plans: [{ id: "enterprise", planKey: "enterprise", name: "Enterprise", benefitIds }],
  } as any;
}

describe("normalisePricing — the AI tokens limit is gone", () => {
  it("has no such row by default", () => {
    expect(DEFAULT_BENEFIT_LIST.some((b) => b.id === "ai-credits" || (b.limit as string | null) === "ai_credits_monthly")).toBe(false);
  });

  it("drops a saved limit row for it, and the plans' ticks on it", () => {
    const out = normalisePricing(saved([...DEFAULT_BENEFIT_LIST, staleLimitRow], ["projects", "ai-credits"]));

    expect(out.benefits.some((b) => b.id === "ai-credits" || (b.limit as string | null) === "ai_credits_monthly")).toBe(false);
    expect(out.plans[0].benefitIds).toEqual(["projects"]);
  });

  it("drops the older fixed-number row for AI credits too", () => {
    const oldRow = { id: "ai-credits", label: "Monthly AI credits included", feature: null, limit: null, unlimitedLabel: "" };
    const out = normalisePricing(saved([oldRow], ["ai-credits"]));

    expect(out.benefits.some((b) => b.id === "ai-credits")).toBe(false);
    expect(out.plans[0].benefitIds).toEqual([]);
  });

  it("keeps the other limit rows", () => {
    const out = normalisePricing(saved([...DEFAULT_BENEFIT_LIST, staleLimitRow], []));

    expect(out.benefits.filter((b) => b.limit).map((b) => b.limit)).toEqual(
      expect.arrayContaining(["full_seats", "projects", "test_cases", "client_companies", "storage_gb", "activity_log_days"])
    );
  });
});
