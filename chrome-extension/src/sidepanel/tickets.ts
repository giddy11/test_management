// src/sidepanel/tickets.ts
// Customer tickets assigned to you, for support agents working next to the
// product: read the ticket, see the ticket agent's diagnosis, reply with the
// suggested customer reply (edited as you like) and move it along. If the
// diagnosis found a bug, file it in one click, already linked to the ticket.
import { type Client, errorText } from "../shared/api";
import { clear, h, timeAgo } from "../shared/dom";
import { TICKET_STATUSES, type TicketDiagnosis, type TicketItem, type WorkItem } from "../shared/types";
import { bugPath } from "../shared/work";
import { appLink, confirmInline, empty, loading, openInApp, problem } from "./ui";

const STATUS_LABEL: Record<string, string> = {
  logged: "Logged",
  acknowledged: "Acknowledged",
  assigned: "Assigned",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
  paused: "Paused",
};

export function mountTickets(pane: HTMLElement, client: Client, onCount: (n: number) => void): void {
  void showList(pane, client, onCount);
}

async function showList(pane: HTMLElement, client: Client, onCount: (n: number) => void): Promise<void> {
  clear(pane, loading("Loading your tickets…"));
  let items: WorkItem[];
  try {
    items = await client.myWork("open", 50, "assigned", "ticket");
  } catch (e) {
    clear(pane, problem(e, () => void showList(pane, client, onCount)));
    return;
  }
  onCount(items.length);
  if (!items.length) {
    clear(pane, empty("📭", "No open tickets", "Customer tickets assigned to you show up here, with the AI's suggested reply ready to send."));
    return;
  }
  clear(
    pane,
    items.map((t) =>
      h(
        "button",
        { class: "guide-row", onclick: () => void showTicket(pane, client, t.id, onCount) },
        h("div", { class: "row between" }, h("strong", { class: "grow" }, t.title), h("span", { class: "badge" }, STATUS_LABEL[t.status] ?? t.status)),
        h("span", { class: "muted small" }, [t.code, t.projectName, timeAgo(t.createdAt)].filter(Boolean).join(" · "))
      )
    )
  );
}

async function showTicket(pane: HTMLElement, client: Client, id: string, onCount: (n: number) => void): Promise<void> {
  const back = h("button", { class: "link small", onclick: () => void showList(pane, client, onCount) }, "← All tickets");
  clear(pane, back, loading("Opening the ticket…"));
  let ticket: TicketItem;
  let diagnosis: TicketDiagnosis | null;
  try {
    [ticket, diagnosis] = await Promise.all([client.getTicket(id), client.latestDiagnosis(id).catch(() => null)]);
  } catch (e) {
    clear(pane, back, problem(e, () => void showTicket(pane, client, id, onCount)));
    return;
  }
  const agent = diagnosis?.report.agent;
  const canManage = ticket.canManage !== false;

  // Reply and status.
  const reply = h("textarea", { rows: 7, maxlength: 3000, placeholder: `Write to ${ticket.submitterName}…` });
  reply.value = ticket.adminResponse ?? agent?.customerReply ?? "";
  const status = h("select", {}, TICKET_STATUSES.map((s) => h("option", { value: s }, STATUS_LABEL[s])));
  status.value = ticket.status;
  const replyBox = h("div", { class: "stack" });
  const sendButton = h("button", { class: "primary", disabled: !canManage }, "Send reply");
  sendButton.addEventListener("click", () => {
    const text = reply.value.trim();
    const changedStatus = status.value !== ticket.status;
    const changedReply = text !== (ticket.adminResponse ?? "");
    if (!changedStatus && !changedReply) return;
    confirmInline(replyBox, `This emails ${ticket.submitterName} ${changedReply ? "your reply" : "the new status"}${changedStatus && changedReply ? " and the new status" : ""}.`, "Send", async () => {
      sendButton.disabled = true;
      try {
        ticket = await client.updateTicket(ticket.id, { ...(changedStatus ? { status: status.value } : {}), ...(changedReply ? { adminResponse: text || null } : {}) });
        replyBox.append(h("div", { class: "notice ok" }, `Sent to ${ticket.submitterName}. Status: ${STATUS_LABEL[ticket.status] ?? ticket.status}.`));
      } catch (e) {
        replyBox.append(h("div", { class: "notice bad" }, errorText(e)));
      } finally {
        sendButton.disabled = false;
      }
    });
  });

  // A bug from the diagnosis.
  const bugBox = h("div", { class: "stack" });
  const draft = agent?.bugDraft;
  if (draft) {
    const make = h("button", { class: "small" }, "🐞 File this bug");
    make.addEventListener("click", async () => {
      make.disabled = true;
      make.textContent = "Filing…";
      try {
        const bug = await client.createBug({
          projectId: ticket.projectId,
          title: draft.title,
          description: `${draft.description}\n\nFrom customer ticket ${ticket.ticketCode}.`,
          stepsToReproduce: draft.stepsToReproduce,
          expectedBehavior: draft.expectedBehavior,
          actualBehavior: draft.actualBehavior,
          severity: draft.severity,
          priority: draft.priority,
        });
        await client.linkTickets({ sourceType: "feedback", sourceId: ticket.id, targetType: "bug", targetId: bug.id, linkType: "related" }).catch(() => undefined);
        clear(bugBox, h("div", { class: "notice ok" }, `${bug.referenceCode} filed and linked to ${ticket.ticketCode}. `, h("a", { onclick: () => openInApp(bugPath(bug.projectId, bug.id)) }, "Open it")));
      } catch (e) {
        make.disabled = false;
        make.textContent = "🐞 File this bug";
        bugBox.append(h("div", { class: "notice bad" }, errorText(e)));
      }
    });
    clear(bugBox, h("div", { class: "small" }, h("strong", {}, "Looks like a bug: "), draft.title), make);
  }

  clear(
    pane,
    h("div", { class: "row between" }, back, appLink(`/all-feedback?q=${encodeURIComponent(ticket.ticketCode)}`)),
    h(
      "div",
      { class: "head" },
      h("span", { class: "muted small" }, [ticket.ticketCode, ticket.channel, timeAgo(ticket.createdAt)].join(" · ")),
      h("h1", {}, ticket.title),
      h(
        "div",
        { class: "row wrap" },
        h("span", { class: "badge" }, STATUS_LABEL[ticket.status] ?? ticket.status),
        ticket.severity ? h("span", { class: `badge ${ticket.severity === "critical" || ticket.severity === "high" ? "bad" : ""}` }, ticket.severity) : null,
        ticket.escalatedAt ? h("span", { class: "badge warn" }, "Escalated") : null
      ),
      h("span", { class: "small" }, "From ", h("strong", {}, ticket.submitterName), ticket.clientCompanyName ? ` · ${ticket.clientCompanyName}` : "")
    ),
    h("details", { class: "about", open: true }, h("summary", {}, "What they said"), h("div", { class: "note small", style: "margin-top:6px" }, ticket.description.slice(0, 4000))),
    agent
      ? h(
          "div",
          { class: "ai-card" },
          h("div", { class: "row between" }, h("strong", {}, "✨ Diagnosis"), diagnosis ? h("span", { class: "muted small" }, `${diagnosis.confidence} confidence · ${timeAgo(diagnosis.createdAt)}`) : null),
          h("div", { class: "small" }, h("strong", {}, agent.headline)),
          agent.summary ? h("div", { class: "small" }, agent.summary) : null,
          agent.workaround ? h("div", { class: "small" }, h("strong", {}, "Workaround: "), agent.workaround) : null,
          agent.nextStep ? h("div", { class: "small muted" }, h("strong", {}, "Next: "), agent.nextStep) : null,
          draft ? bugBox : null
        )
      : h("div", { class: "notice info" }, "No AI diagnosis on this ticket yet. Diagnose it from the web app or the VS Code extension and the suggested reply appears here."),
    h("h2", {}, "Reply"),
    agent?.customerReply && !ticket.adminResponse ? h("span", { class: "muted small" }, "Suggested by the diagnosis. Edit it before sending.") : null,
    reply,
    h("label", { class: "field" }, "Status", status),
    canManage ? null : h("div", { class: "notice warn" }, "You can read this ticket but not reply from here."),
    h("div", { class: "actions" }, sendButton),
    replyBox
  );
}
