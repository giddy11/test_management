// src/shared/guestTickets.ts
// A customer's own tickets, right inside the extension — no web page redirect,
// and no 6-digit code needed for tickets sent from this extension (they carry
// their own signed receipt). Customers who also filed tickets from a web form
// or WhatsApp can optionally link their email once to pull those in too.
import { ApiError, errorText } from "./api";
import { clear, h, openTab, timeAgo } from "./dom";
import { createScreenRecordBox, type ScreenRecordBox } from "./screenRecord";
import {
  type GuestComment,
  type GuestEmailSession,
  type GuestReportType,
  type GuestTicket,
  type GuestTicketProof,
  type GuestTicketStatus,
  addGuestTicketComment,
  getGuestEmailSession,
  getProfile,
  listGuestTicketComments,
  listGuestTicketsByCode,
  listSavedGuestTickets,
  rateGuestTicket,
  requestGuestTicketsCode,
  setGuestEmailSession,
} from "./guest";

const TYPE_ICON: Record<GuestReportType, string> = {
  bug: "🐞",
  feature_request: "💡",
  complaint: "😟",
};

const TYPE_LABEL: Record<GuestReportType, string> = {
  bug: "Bug",
  feature_request: "Idea",
  complaint: "Complaint",
};

const STATUS_LABEL: Record<GuestTicketStatus, string> = {
  received: "Received",
  in_progress: "In progress",
  resolved: "Resolved",
};

const STATUS_BADGE: Record<GuestTicketStatus, string> = {
  received: "badge warn",
  in_progress: "badge brand",
  resolved: "badge ok",
};

const MAX_FILES = 5;
const MAX_FILE_MB = 25;
const ACCEPT_FILES = "image/png,image/jpeg,image/webp,video/webm,video/mp4,video/quicktime,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.log,.har,.json,.zip";

export interface GuestTicketsView {
  refresh: () => Promise<void>;
  openTicket: (ticketId: string) => Promise<void>;
  dispose: () => void;
}

export function mountGuestTickets(pane: HTMLElement, opts: { initialTicketId?: string; onNewReport?: () => void } = {}): GuestTicketsView {
  let tickets: GuestTicket[] = [];
  let session: GuestEmailSession | null = null;
  let openTicketId: string | null = opts.initialTicketId ?? null;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let activeRecorder: ScreenRecordBox | null = null;
  let disposed = false;

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = undefined;
    activeRecorder?.stopAndCleanup();
    activeRecorder = null;
  };

  const loadAll = async (): Promise<GuestTicket[]> => {
    const [saved, savedSession] = await Promise.all([listSavedGuestTickets(), getGuestEmailSession()]);
    session = savedSession;
    let byEmail: GuestTicket[] = [];
    if (savedSession) {
      try {
        byEmail = await listGuestTicketsByCode(savedSession.email, savedSession.code);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          await setGuestEmailSession(null);
          session = null;
        }
      }
    }
    const merged = new Map<string, GuestTicket>();
    for (const t of saved) merged.set(t.id, t);
    for (const t of byEmail) {
      const existing = merged.get(t.id);
      merged.set(t.id, existing ? { ...t, ticketSecret: existing.ticketSecret } : t);
    }
    tickets = [...merged.values()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return tickets;
  };

  const proofFor = (t: GuestTicket): GuestTicketProof | null => {
    if (t.ticketSecret) return { ticketSecret: t.ticketSecret };
    if (session) return session;
    return null;
  };

  const showList = async (reload = true): Promise<void> => {
    stopPolling();
    openTicketId = null;
    if (reload) {
      clear(pane, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your tickets…"));
      try {
        await loadAll();
      } catch (e) {
        if (disposed) return;
        clear(
          pane,
          h("div", { class: "stack" }, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => void showList(true) }, "Try again"))
        );
        return;
      }
    }
    if (disposed) return;

    const lookupSection = await buildEmailLookupSection(() => void showList(true));

    clear(
      pane,
      h(
        "div",
        { class: "row between" },
        h("strong", {}, tickets.length ? `Your tickets (${tickets.length})` : "Your tickets"),
        h("button", { class: "small", onclick: () => void showList(true), title: "Check for new updates" }, "↻ Refresh")
      ),
      tickets.length
        ? h(
            "div",
            { class: "stack" },
            tickets.map((t) => renderTicketRow(t, () => void showDetail(t)))
          )
        : h(
            "div",
            { class: "empty" },
            h("div", { class: "big" }, "🎫"),
            h("strong", {}, "No tickets in this browser yet"),
            h("p", { class: "muted small" }, "Any report you send from this extension appears here automatically — no sign-in or code needed."),
            opts.onNewReport ? h("button", { class: "primary small", onclick: opts.onNewReport }, "Report something") : null
          ),
      lookupSection
    );
  };

  const renderTicketRow = (t: GuestTicket, onOpen: () => void): HTMLElement =>
    h(
      "button",
      { class: "guide-row", onclick: onOpen },
      h(
        "div",
        { class: "row between" },
        h("span", { class: "ellipsis grow", style: "font-weight:600" }, `${TYPE_ICON[t.type] ?? "🎫"} ${t.title}`),
        h("span", { class: STATUS_BADGE[t.status] }, STATUS_LABEL[t.status])
      ),
      h(
        "div",
        { class: "muted small ellipsis" },
        [
          t.ticketCode,
          t.clientCompanyName ? `via ${t.clientCompanyName}` : null,
          t.projectName,
          timeAgo(t.createdAt),
        ]
          .filter(Boolean)
          .join(" · ")
      ),
      t.note ? h("div", { class: "muted small ellipsis" }, `💬 ${t.note}`) : null
    );

  const showDetail = async (ticket: GuestTicket): Promise<void> => {
    stopPolling();
    openTicketId = ticket.id;
    const proof = proofFor(ticket);
    const back = h("button", { class: "link small", onclick: () => void showList(false) }, "← All tickets");

    if (!proof) {
      clear(pane, back, h("div", { class: "notice warn" }, "Verify your email below to open this ticket's conversation."));
      return;
    }

    const threadBox = h("div", { class: "stack" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading conversation…"));
    const ratingBox = h("div");
    const paintRating = () => {
      clear(ratingBox);
      if (ticket.status !== "resolved") return;
      if (ticket.rating != null) {
        clear(
          ratingBox,
          h("div", { class: "card soft small row between" }, h("span", { class: "muted" }, "Your rating"), h("span", { style: "color:#e7a33e;letter-spacing:2px" }, "★".repeat(ticket.rating) + "☆".repeat(5 - ticket.rating)))
        );
        return;
      }
      const stars = [1, 2, 3, 4, 5].map((n) => {
        const btn = h(
          "button",
          {
            type: "button",
            class: "small",
            style: "padding:2px 6px;font-size:14px",
            title: `Rate ${n} star${n === 1 ? "" : "s"}`,
            onclick: async () => {
              for (const b of stars) b.disabled = true;
              try {
                const updated = await rateGuestTicket(ticket.id, proof, n);
                ticket = { ...updated, ticketSecret: ticket.ticketSecret };
                tickets = tickets.map((x) => (x.id === ticket.id ? ticket : x));
                paintRating();
              } catch (e) {
                for (const b of stars) b.disabled = false;
                ratingBox.append(h("div", { class: "notice bad small" }, errorText(e)));
              }
            },
          },
          "★"
        );
        return btn;
      });
      clear(
        ratingBox,
        h(
          "div",
          { class: "card soft stack small" },
          h("strong", {}, "How was the support?"),
          h("div", { class: "row" }, ...stars)
        )
      );
    };

    // Reply composer (with optional screen recording + file attachment)
    const replyInput = h("textarea", { rows: 3, maxlength: 3000, placeholder: "Write a reply, record your screen, or attach a file…" });
    const fileInput = h("input", { type: "file", accept: ACCEPT_FILES, multiple: true, class: "hidden" });
    const filesRow = h("div", { class: "row wrap" });
    const replyError = h("div", { class: "notice bad small hidden" });
    let pickedFiles: File[] = [];
    // Side panels can't prompt for the microphone the very first time, so keep
    // tab audio + screen video enabled here (report.html is a full tab and
    // supports microphone too).
    const isFullTab = location.pathname.endsWith("/report.html");
    const recorderBox = createScreenRecordBox({ allowVoice: isFullTab });
    activeRecorder = recorderBox;
    const recorderHost = h("div", { class: "hidden" }, recorderBox.element);
    const toggleRecorderBtn = h(
      "button",
      {
        type: "button",
        class: "small",
        onclick: () => recorderHost.classList.toggle("hidden"),
      },
      "🔴 Record"
    );

    const paintFiles = () => {
      clear(
        filesRow,
        pickedFiles.map((f, idx) =>
          h(
            "span",
            { class: "badge", style: "display:inline-flex;align-items:center;gap:4px" },
            f.name.length > 22 ? `${f.name.slice(0, 20)}…` : f.name,
            h(
              "a",
              {
                title: "Remove",
                onclick: () => {
                  pickedFiles = pickedFiles.filter((_, j) => j !== idx);
                  paintFiles();
                },
              },
              "×"
            )
          )
        )
      );
    };

    fileInput.addEventListener("change", () => {
      replyError.classList.add("hidden");
      const incoming = Array.from(fileInput.files ?? []);
      fileInput.value = "";
      const tooBig = incoming.find((f) => f.size > MAX_FILE_MB * 1024 * 1024);
      if (tooBig) {
        replyError.textContent = `"${tooBig.name}" is over ${MAX_FILE_MB} MB.`;
        replyError.classList.remove("hidden");
        return;
      }
      pickedFiles = [...pickedFiles, ...incoming].slice(0, MAX_FILES);
      paintFiles();
    });

    const attachBtn: HTMLButtonElement = h("button", { type: "button", class: "small", onclick: () => fileInput.click() }, "📎 Attach");
    const sendBtn: HTMLButtonElement = h("button", { type: "button", class: "primary small" }, "Send reply");

    const loadComments = async (quiet = false) => {
      try {
        const comments = await listGuestTicketComments(ticket.id, proof);
        if (disposed || openTicketId !== ticket.id) return;
        renderComments(threadBox, comments);
      } catch (e) {
        if (disposed || openTicketId !== ticket.id || quiet) return;
        clear(threadBox, h("div", { class: "notice bad small" }, errorText(e)));
      }
    };

    sendBtn.addEventListener("click", async () => {
      if (recorderBox.isRecording()) {
        replyError.textContent = "Stop your screen recording first so it can be sent.";
        replyError.classList.remove("hidden");
        return;
      }
      const videoFile = recorderBox.file();
      const allFiles = [...(videoFile ? [videoFile] : []), ...pickedFiles].slice(0, MAX_FILES);
      const body = replyInput.value.trim() || (allFiles.length ? "Attached recording." : "");
      if (!body && !allFiles.length) return;
      replyError.classList.add("hidden");
      sendBtn.disabled = attachBtn.disabled = toggleRecorderBtn.disabled = true;
      sendBtn.textContent = "Sending…";
      try {
        await addGuestTicketComment(ticket.id, proof, body, allFiles);
        replyInput.value = "";
        pickedFiles = [];
        paintFiles();
        recorderBox.stopAndCleanup();
        recorderHost.classList.add("hidden");
        await loadComments();
      } catch (e) {
        replyError.textContent = errorText(e);
        replyError.classList.remove("hidden");
      } finally {
        sendBtn.disabled = attachBtn.disabled = toggleRecorderBtn.disabled = false;
        sendBtn.textContent = "Send reply";
      }
    });

    paintRating();

    clear(
      pane,
      h(
        "div",
        { class: "row between" },
        back,
        h("button", { class: "small", onclick: () => void loadComments(false), title: "Check for new replies" }, "↻ Refresh")
      ),
      h(
        "div",
        { class: "head" },
        h(
          "div",
          { class: "row wrap" },
          h("code", {}, ticket.ticketCode),
          h("span", { class: "badge" }, `${TYPE_ICON[ticket.type] ?? ""} ${TYPE_LABEL[ticket.type] ?? ticket.type}`),
          h("span", { class: STATUS_BADGE[ticket.status] }, STATUS_LABEL[ticket.status])
        ),
        h("h1", {}, ticket.title),
        h(
          "span",
          { class: "muted small" },
          [ticket.clientCompanyName ? `via ${ticket.clientCompanyName}` : null, ticket.projectName, new Date(ticket.createdAt).toLocaleString()]
            .filter(Boolean)
            .join(" · ")
        )
      ),
      ticket.note
        ? h(
            "div",
            { class: "card soft stack small", style: "border-left:3px solid var(--brand)" },
            h("strong", {}, "Latest update from support"),
            h("div", { class: "note" }, ticket.note)
          )
        : null,
      ratingBox,
      h("h2", {}, "Conversation"),
      threadBox,
      h(
        "div",
        { class: "stack" },
        replyInput,
        recorderHost,
        filesRow,
        fileInput,
        replyError,
        h("div", { class: "row between" }, h("div", { class: "row" }, attachBtn, toggleRecorderBtn), sendBtn)
      )
    );

    await loadComments();
    // Keep the open thread fresh while the customer is looking at it.
    pollTimer = setInterval(() => void loadComments(true), 15_000);
  };

  void (async () => {
    if (openTicketId) {
      clear(pane, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Opening your ticket…"));
      try {
        await loadAll();
        const found = tickets.find((t) => t.id === openTicketId);
        if (found) {
          await showDetail(found);
          return;
        }
      } catch {
        // Fall back to the list view below.
      }
    }
    await showList(true);
  })();

  return {
    refresh: () => showList(true),
    openTicket: async (ticketId: string) => {
      openTicketId = ticketId;
      if (!tickets.some((t) => t.id === ticketId)) await loadAll().catch(() => []);
      const found = tickets.find((t) => t.id === ticketId);
      if (found) await showDetail(found);
      else await showList(false);
    },
    dispose: () => {
      disposed = true;
      stopPolling();
    },
  };
}

function renderComments(box: HTMLElement, comments: GuestComment[]): void {
  if (!comments.length) {
    clear(box, h("p", { class: "muted small" }, "No replies yet. You'll also get an email when the team writes back — or send a message below."));
    return;
  }
  clear(
    box,
    comments.map((c) => {
      const mine = c.authorType === "submitter";
      return h(
        "div",
        {
          class: `card stack small${mine ? "" : " soft"}`,
          style: mine ? "border-color:var(--brand-soft)" : "border-left:3px solid var(--brand)",
        },
        h(
          "div",
          { class: "row between" },
          h("strong", {}, mine ? "You" : "Support team"),
          h("span", { class: "muted", style: "font-size:11px" }, timeAgo(c.createdAt))
        ),
        c.body ? h("div", { class: "note" }, c.body) : null,
        c.attachments.length
          ? h(
              "div",
              { class: "row wrap" },
              c.attachments.map((a) =>
                a.mimeType?.startsWith("image/")
                  ? h(
                      "a",
                      { onclick: () => openTab(a.url), title: a.name ?? "Open image" },
                      h("img", {
                        src: a.url,
                        alt: a.name ?? "Attachment",
                        style: "width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--border)",
                      })
                    )
                  : a.mimeType?.startsWith("video/") || /\.(webm|mp4|mov)$/i.test(a.name ?? "")
                    ? h("video", {
                        src: a.url,
                        controls: true,
                        preload: "metadata",
                        style: "width:100%;max-height:160px;background:#000;border-radius:6px",
                      })
                    : h("a", { class: "badge", onclick: () => openTab(a.url) }, `📄 ${a.name ?? "Attachment"}`)
              )
            )
          : null
      );
    })
  );
}

// Optional collapsible helper at the bottom of the list for customers who also
// submitted tickets outside this browser/extension (e.g. web form or WhatsApp).
async function buildEmailLookupSection(onLinked: () => void): Promise<HTMLElement> {
  const existing = await getGuestEmailSession();
  if (existing) {
    return h(
      "div",
      { class: "row between muted small", style: "padding-top:4px;border-top:1px solid var(--border)" },
      h("span", { class: "ellipsis" }, `Showing web & extension tickets for ${existing.email}`),
      h(
        "a",
        {
          onclick: async () => {
            await setGuestEmailSession(null);
            onLinked();
          },
        },
        "Unlink"
      )
    );
  }

  const profile = await getProfile();
  const details = h("details", { class: "about small" });
  const summary = h("summary", { class: "muted" }, "Submitted tickets from another device or web form?");
  const body = h("div", { class: "stack", style: "margin-top:8px" });
  const emailInput = h("input", { type: "email", placeholder: "you@example.com", value: profile?.email ?? "" });
  const codeInput = h("input", { type: "text", inputmode: "numeric", maxlength: 6, placeholder: "6-digit code" });
  const msg = h("div", { class: "notice bad small hidden" });

  const paintEmailStep = () => {
    msg.className = "notice bad small hidden";
    const sendBtn: HTMLButtonElement = h("button", { type: "button", class: "small" }, "Email me a code");
    sendBtn.addEventListener("click", async () => {
      const email = emailInput.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        msg.textContent = "Enter the email address you used.";
        msg.classList.remove("hidden");
        return;
      }
      msg.classList.add("hidden");
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending…";
      try {
        await requestGuestTicketsCode(email);
        paintCodeStep(email);
      } catch (e) {
        sendBtn.disabled = false;
        sendBtn.textContent = "Email me a code";
        msg.textContent = errorText(e);
        msg.classList.remove("hidden");
      }
    });
    clear(
      body,
      h("span", { class: "muted" }, "Tickets sent from this extension show up automatically above. To also pull in older tickets from a web form, verify your email once:"),
      emailInput,
      msg,
      h("div", { class: "row" }, sendBtn)
    );
  };

  const paintCodeStep = (email: string) => {
    msg.classList.add("hidden");
    codeInput.value = "";
    const resendBtn: HTMLButtonElement = h("button", { type: "button", class: "small" }, "Resend code");
    resendBtn.addEventListener("click", async () => {
      msg.classList.add("hidden");
      resendBtn.disabled = true;
      resendBtn.textContent = "Sending…";
      try {
        await requestGuestTicketsCode(email);
        msg.className = "notice info small";
        msg.textContent = `Sent a new code to ${email}.`;
      } catch (e) {
        msg.className = "notice bad small";
        msg.textContent = errorText(e);
      } finally {
        resendBtn.disabled = false;
        resendBtn.textContent = "Resend code";
      }
    });
    const verifyBtn: HTMLButtonElement = h("button", { type: "button", class: "primary small" }, "Load tickets");
    verifyBtn.addEventListener("click", async () => {
      const code = codeInput.value.replace(/\D/g, "");
      if (code.length !== 6) {
        msg.className = "notice bad small";
        msg.textContent = "Enter the 6-digit code from your email.";
        return;
      }
      msg.classList.add("hidden");
      verifyBtn.disabled = true;
      verifyBtn.textContent = "Checking…";
      try {
        await listGuestTicketsByCode(email, code);
        await setGuestEmailSession({ email, code });
        onLinked();
      } catch (e) {
        verifyBtn.disabled = false;
        verifyBtn.textContent = "Load tickets";
        msg.className = "notice bad small";
        msg.textContent = errorText(e);
      }
    });
    clear(
      body,
      h("span", { class: "muted" }, `Enter the 6-digit code sent to ${email}:`),
      codeInput,
      msg,
      h(
        "div",
        { class: "row between" },
        h("div", { class: "row" }, h("button", { type: "button", class: "small", onclick: paintEmailStep }, "← Back"), resendBtn),
        verifyBtn
      )
    );
    codeInput.focus();
  };

  paintEmailStep();
  details.append(summary, body);
  return details;
}
