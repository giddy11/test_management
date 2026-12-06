// src/report/guest.ts
// The report page for a customer without an account (shared/guest.ts): which
// product, who they are (name, email, phone, remembered), what kind of report,
// their own words written up by the AI, and the marked-up screenshot with the
// page's technical details. Sent through the product's public ticket form, so
// it lands in that product's Feedback in ServiceDesk4u.
import { errorText } from "../shared/api";
import { clear, h, openTab } from "../shared/dom";
import { type GuestProduct, type GuestReportType, GUEST_TYPES, draftReport, getProfile, phoneE164, rememberProduct, sendReport, setGuestMode, setProfile } from "../shared/guest";
import { productBox } from "../shared/guestProduct";
import { endpoints } from "../shared/settings";
import type { Capture } from "../shared/types";
import type { Annotator } from "./annotate";
import { blobToDataUrl } from "./annotate";
import { environmentLine, logCounts, logSummaryForAi, pageAddress } from "./logText";

const DESCRIPTION_MAX = 5000;

export interface GuestFormOptions {
  capture: Capture;
  annotator: () => Annotator | null;
  type: GuestReportType;
  onDirty: () => void;
  onSent: () => void;
  onTeamSignIn: () => void;
}

export async function buildGuestForm(right: HTMLElement, o: GuestFormOptions): Promise<void> {
  const c = o.capture;
  let product: GuestProduct | null = null;
  const profile = await getProfile();

  const productEl = productBox(c.url || undefined, (p) => {
    product = p;
    draftButton.disabled = !p?.extensionReports;
    draftNote.textContent = p && !p.extensionReports ? "AI help is off for this product." : "Uses your words, the screenshot and the page's errors.";
  });

  // What kind of report
  let type: GuestReportType = o.type;
  const typeButtons = GUEST_TYPES.map((t) => {
    const b: HTMLButtonElement = h("button", { type: "button", class: "chip" }, `${t.icon} ${t.label}`);
    b.addEventListener("click", () => {
      type = t.value;
      paintTypes();
      o.onDirty();
    });
    return { t, b };
  });
  const paintTypes = () => {
    for (const { t, b } of typeButtons) b.classList.toggle("on", t.value === type);
    rough.placeholder =
      type === "bug"
        ? "What were you doing, and what went wrong? e.g. I pressed Pay and nothing happened."
        : type === "feature_request"
          ? "What would you like it to do, and why? e.g. I'd like to download my invoices as PDF."
          : "What happened, and what would you like done about it?";
    shotLabel.lastChild!.textContent = type === "bug" ? " Include the screenshot" : " Include the screenshot (if it helps)";
  };

  // Who they are
  const name = h("input", { type: "text", maxlength: 120, autocomplete: "name", value: profile?.name ?? "" });
  const email = h("input", { type: "email", maxlength: 255, autocomplete: "email", value: profile?.email ?? "" });
  const phone = h("input", { type: "tel", maxlength: 24, autocomplete: "tel", placeholder: "+234 801 234 5678", value: profile?.phone ?? "" });

  // Their words, and the AI
  const rough = h("textarea", { rows: 4, maxlength: 3000 });
  const draftButton: HTMLButtonElement = h("button", { class: "primary", disabled: true }, "✨ Write it up with AI");
  const draftNote = h("span", { class: "muted small" }, "Uses your words, the screenshot and the page's errors.");
  const aiStatus = h("div", { class: "small hidden" });
  const followUps = h("div", { class: "stack" });
  let questions: { question: string; input: HTMLInputElement }[] = [];

  const title = h("input", { type: "text", maxlength: 200, placeholder: "A short summary" });
  const description = h("textarea", { rows: 9, maxlength: 4000 });

  // The proof
  const counts = logCounts(c);
  const shot = h("input", { type: "checkbox", checked: true });
  const shotLabel = h("label", { class: "choice small" }, shot, " Include the screenshot");
  const details = h("input", { type: "checkbox", checked: true });
  const detailBits = [
    c.url ? "the page address" : "",
    c.browser ? "your browser" : "",
    counts.errors || counts.failedRequests ? `${counts.errors + counts.failedRequests} error${counts.errors + counts.failedRequests === 1 ? "" : "s"} the page logged` : "",
  ].filter(Boolean);

  for (const el of [name, email, phone, rough, title, description]) el.addEventListener("input", o.onDirty);

  draftButton.addEventListener("click", async () => {
    if (!product) return;
    const words = rough.value.trim();
    if (!words && !title.value.trim() && !description.value.trim()) {
      rough.focus();
      return showAi("notice warn", "First say in your own words what it's about.");
    }
    draftButton.disabled = true;
    showAi("small muted", "Writing it up. This takes a few seconds.");
    try {
      const a = o.annotator();
      const images = a && shot.checked && type === "bug" ? [await aiImage(a)] : [];
      const answers = questions.filter((q) => q.input.value.trim()).map((q) => ({ question: q.question, answer: q.input.value.trim() }));
      const d = await draftReport(product.token, {
        type,
        roughDescription: words || undefined,
        form: { title: title.value.trim() || undefined, description: description.value.trim() || undefined },
        answers: answers.length ? answers : undefined,
        pageUrl: c.url ? pageAddress(c.url) : undefined,
        browserLog: type === "bug" ? logSummaryForAi(c, 2500) || undefined : undefined,
        images: images.length ? images : undefined,
      });
      title.value = d.title;
      description.value = d.description;
      o.onDirty();
      showAi("small", d.imagesIgnored ? "Done. Check it and change anything that's not right. (The AI couldn't look at the screenshot this time.)" : "Done. Check it and change anything that's not right.");
      questions = d.followUpQuestions.map((q) => ({ question: q, input: h("input", { type: "text", maxlength: 1000 }) }));
      clear(
        followUps,
        questions.length ? h("strong", { class: "small" }, "To make it clearer") : null,
        ...questions.map((q) => h("label", { class: "field small" }, q.question, q.input)),
        questions.length ? h("span", { class: "muted small" }, "Answer what you can, then press Write it up again.") : null
      );
      draftButton.textContent = "✨ Write it up again";
    } catch (e) {
      showAi("notice bad", errorText(e));
    } finally {
      draftButton.disabled = !product?.extensionReports;
    }
  });

  function showAi(cls: string, text: string): void {
    aiStatus.className = cls;
    aiStatus.textContent = text;
  }

  // Send
  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const send: HTMLButtonElement = h("button", { class: "primary block" }, "Send");
  const fail = (text: string, focus?: HTMLElement) => {
    error.textContent = text;
    error.classList.remove("hidden");
    focus?.focus();
  };
  send.addEventListener("click", async () => {
    error.classList.add("hidden");
    if (!product) return fail("First choose which product this is about (above).");
    const who = { name: name.value.trim(), email: email.value.trim(), phone: phoneE164(phone.value) ?? "" };
    if (!who.name) return fail("Please give your name.", name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email)) return fail("Please give an email address we can reply to.", email);
    if (!who.phone) return fail("Please give your phone number with the country code, e.g. +234 801 234 5678.", phone);
    if (!title.value.trim()) return fail("Please add a short summary, or press Write it up with AI.", title);
    if (!description.value.trim() && !rough.value.trim()) return fail("Please say what it's about.", rough);

    send.disabled = true;
    send.textContent = "Sending…";
    try {
      const images: Blob[] = [];
      const a = o.annotator();
      if (a && shot.checked) images.push(await screenshotFile(a));
      const text = composeDescription(description.value.trim() || rough.value.trim(), details.checked ? technicalDetails(c) : "");
      await sendReport(product.token, { type, title: title.value.trim(), description: text, profile: who, images });
      await setProfile(who);
      await rememberProduct(product.token, c.url || undefined);
      o.onSent();
      await showSent(right, product, who.email);
    } catch (e) {
      send.disabled = false;
      send.textContent = "Send";
      fail(errorText(e));
    }
  });

  clear(
    right,
    h(
      "div",
      { class: "stack" },
      h("h2", { style: "margin:0" }, "Tell the team"),
      h("p", { class: "muted small", style: "margin:0" }, "No account needed. Your report goes straight to the product's team, and they reply by email."),
      productEl,
      h("div", { class: "row wrap" }, ...typeButtons.map((x) => x.b)),
      h("div", { class: "ai-box" }, h("label", { class: "field" }, "In your own words", rough), h("div", { class: "row" }, draftButton, draftNote), aiStatus, followUps),
      h("label", { class: "field" }, "Summary", title),
      h("label", { class: "field" }, "Details", description),
      h("div", { class: "stack" }, shotLabel, detailBits.length ? h("label", { class: "choice small" }, details, ` Include ${detailBits.join(", ")}`) : null),
      h(
        "fieldset",
        { class: "stack", style: "border:1px solid var(--border);border-radius:var(--radius);padding:10px" },
        h("legend", { class: "small" }, "So the team can reply"),
        h("label", { class: "field" }, "Your name", name),
        h("div", { class: "two" }, h("label", { class: "field" }, "Email", email), h("label", { class: "field" }, "Phone", phone)),
        h("span", { class: "muted small" }, "Kept in this browser for next time. The team sees them with your report.")
      ),
      error,
      send,
      h(
        "p",
        { class: "muted small", style: "margin:0" },
        "On the product's team? ",
        h(
          "a",
          {
            onclick: async () => {
              await setGuestMode("team");
              o.onTeamSignIn();
            },
          },
          "Sign in to ServiceDesk4u"
        )
      )
    )
  );
  if (detailBits.length === 0) details.checked = false;
  paintTypes();
  (name.value ? rough : name).focus();
}

async function showSent(right: HTMLElement, product: GuestProduct, email: string): Promise<void> {
  const { appUrl } = await endpoints();
  clear(
    right,
    h(
      "div",
      { class: "stack", style: "text-align:center;padding:24px 0" },
      h("div", { style: "font-size:40px" }, "✅"),
      h("h2", { style: "margin:0" }, `Sent to ${product.projectName}`),
      h("p", { class: "muted", style: "margin:0" }, `We emailed a confirmation to ${email}. The team will reply there as they work on it.`),
      h("button", { class: "primary", onclick: () => openTab(`${appUrl}/my-tickets`) }, "See my tickets"),
      h("button", { onclick: () => window.close() }, "Close")
    )
  );
}

// The page's details for the team, under the customer's own text.
function technicalDetails(c: Capture): string {
  const lines = [
    c.url ? `Page: ${pageAddress(c.url)}` : "",
    environmentLine(c) ? `Browser: ${environmentLine(c)}` : "",
    logSummaryForAi(c, 1500),
  ].filter(Boolean);
  return lines.length ? `— Technical details (from the ServiceDesk4u extension) —\n${lines.join("\n")}` : "";
}

function composeDescription(text: string, details: string): string {
  if (!details) return text.slice(0, DESCRIPTION_MAX);
  const room = DESCRIPTION_MAX - details.length - 2;
  const body = text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text;
  return `${body}\n\n${details}`.slice(0, DESCRIPTION_MAX);
}

// The public form takes images up to 5 MB.
async function screenshotFile(a: Annotator): Promise<Blob> {
  const png = await a.toBlob("image/png");
  if (png.size <= 4_800_000) return png;
  for (const [width, quality] of [[2000, 0.85], [1600, 0.8], [1200, 0.75]] as const) {
    const jpg = await a.toBlob("image/jpeg", quality, width);
    if (jpg.size <= 4_800_000) return jpg;
  }
  throw new Error("The screenshot is too big to send. Untick it, or capture just the visible part.");
}

// A JPEG small enough for the AI request (≤450 000 base64 characters).
async function aiImage(a: Annotator): Promise<{ mimeType: "image/jpeg"; data: string }> {
  for (const [width, quality] of [[1400, 0.72], [1100, 0.62], [800, 0.55], [600, 0.5]] as const) {
    const data = (await blobToDataUrl(await a.toBlob("image/jpeg", quality, width))).split(",")[1] ?? "";
    if (data.length <= 440_000) return { mimeType: "image/jpeg", data };
  }
  throw new Error("The screenshot is too detailed for the AI. Untick it and try again.");
}
