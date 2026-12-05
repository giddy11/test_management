// src/sidepanel/it.ts
// The IT service desk: requests waiting for your approval (approve or reject
// right here), the requests you raised, and a way to raise a new one with the
// AI filling in the form from a plain description (create.html).
import { type Client, errorText } from "../shared/api";
import { clear, h, timeAgo } from "../shared/dom";
import { send } from "../shared/messages";
import type { ServiceRequest } from "../shared/types";
import { activeTab, empty, loading, openInApp, problem } from "./ui";

const PRIORITY_BADGE: Record<string, string> = { critical: "bad", high: "warn", medium: "", low: "" };

export function mountIt(pane: HTMLElement, client: Client, onCount: (n: number) => void): void {
  void render(pane, client, onCount);
}

async function render(pane: HTMLElement, client: Client, onCount: (n: number) => void): Promise<void> {
  clear(pane, loading("Loading the service desk…"));
  let approvals: ServiceRequest[];
  let mine: ServiceRequest[];
  try {
    [approvals, mine] = await Promise.all([client.pendingApprovals().catch(() => []), client.myRequests()]);
  } catch (e) {
    clear(pane, problem(e, () => void render(pane, client, onCount)));
    return;
  }
  onCount(approvals.length);
  const raise = h(
    "button",
    {
      class: "primary block",
      onclick: async () => {
        const tab = await activeTab();
        await send({ type: "create:open", kind: "it", url: tab?.url ?? "", title: tab?.title ?? "" });
      },
    },
    "＋ Raise an IT request"
  );

  const approvalList = h("div", { class: "stack" });
  const refreshApprovals = () => {
    onCount(approvals.length);
    clear(approvalList, approvals.length ? approvals.map((r) => approvalCard(client, r, () => ((approvals = approvals.filter((a) => a.id !== r.id)), refreshApprovals()))) : h("p", { class: "muted small" }, "Nothing waiting for you."));
  };
  refreshApprovals();

  clear(
    pane,
    raise,
    h("h2", {}, "Waiting for your approval"),
    approvalList,
    h("h2", {}, "Your open requests"),
    mine.length
      ? mine.map((r) =>
          h(
            "button",
            { class: "guide-row", onclick: () => openInApp(`/requests/${r.id}`) },
            h("div", { class: "row between" }, h("strong", { class: "grow" }, r.title), h("span", { class: `badge ${r.status === "info_requested" ? "warn" : ""}` }, statusLabel(r.status))),
            h("span", { class: "muted small" }, [r.reference, r.item?.name, timeAgo(r.submittedAt ?? r.createdAt)].filter(Boolean).join(" · ")),
            r.status === "info_requested" ? h("span", { class: "small", style: "color:var(--warn)" }, "IT needs more information from you.") : null
          )
        )
      : empty("🗂️", "No open requests", "Need a laptop, access to a system or help with something? Raise it above and the AI fills in the form for you.")
  );
}

function approvalCard(client: Client, r: ServiceRequest, onDecided: () => void): HTMLElement {
  const card = h("div", { class: "check" });
  const answers = Object.entries(r.formValues ?? {}).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  const comment = h("textarea", { rows: 2, maxlength: 2000, placeholder: "Comment (needed to reject)" });
  const status = h("div");

  const decide = async (approve: boolean) => {
    const text = comment.value.trim();
    if (!approve && !text) {
      comment.focus();
      clear(status, h("div", { class: "notice warn" }, "Say why you're rejecting it: the requester sees this."));
      return;
    }
    clear(status, loading(approve ? "Approving…" : "Rejecting…"));
    try {
      if (approve) await client.approveRequest(r.id, text || undefined);
      else await client.rejectRequest(r.id, text);
      clear(card, h("div", { class: `notice ${approve ? "ok" : "warn"}` }, `${r.reference} ${approve ? "approved" : "rejected"}. ${r.requester.name} has been told.`));
      setTimeout(onDecided, 2500);
    } catch (e) {
      clear(status, h("div", { class: "notice bad" }, errorText(e)));
    }
  };

  clear(
    card,
    h("div", { class: "row between" }, h("span", { class: "check-title grow" }, r.title), h("span", { class: `badge ${PRIORITY_BADGE[r.priority] ?? ""}` }, r.priority)),
    h("span", { class: "small muted" }, [r.reference, r.item?.name, `from ${r.requester.name}`, r.requestedFor && r.requestedFor.name !== r.requester.name ? `for ${r.requestedFor.name}` : null, timeAgo(r.submittedAt ?? r.createdAt)].filter(Boolean).join(" · ")),
    r.overdue ? h("span", { class: "badge bad" }, "Overdue") : r.approvalDueAt ? h("span", { class: "small muted" }, `Approval due ${new Date(r.approvalDueAt).toLocaleString()}`) : null,
    r.description ? h("div", { class: "note small" }, r.description.slice(0, 1200)) : null,
    r.businessJustification ? h("div", { class: "small" }, h("strong", {}, "Why: "), r.businessJustification) : null,
    answers.length ? h("details", {}, h("summary", { class: "small" }, "Form answers"), h("dl", { class: "answers small" }, answers.map(([k, v]) => [h("dt", {}, k), h("dd", {}, Array.isArray(v) ? v.join(", ") : String(v))]))) : null,
    comment,
    h("div", { class: "actions" }, h("button", { class: "ok on small", onclick: () => void decide(true) }, "✓ Approve"), h("button", { class: "bad small", onclick: () => void decide(false) }, "✕ Reject"), h("a", { class: "small", onclick: () => openInApp(`/requests/${r.id}`) }, "Details")),
    status
  );
  return card;
}

function statusLabel(s: string): string {
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
