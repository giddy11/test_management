// shared/utils/mail/support.mail.ts
// Client-company IT support tier emails. Layout/transport/helpers live in
// shared/utils/mailer.js — this file only composes bodies (§22.7 domain split).
import { sendEmail } from "./emailSender";

const {
  emailLayout,
  resolveFooterEmail,
  ctaButton,
  escapeAndLineBreak,
  escapeHtml,
  defangLinks,
} = require("../mailer");

// ── Supporter account created by an org admin ────────────────────────────────
export async function sendSupporterInviteEmail(
  to: string,
  firstName: string,
  companyName: string,
  productName: string,
  password: string,
  loginUrl: string,
  organizationId?: string | null
) {
  const name = defangLinks(firstName);
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;font-weight:700;color:#0f172a">Your support account is ready</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(name)}, a ServiceDesk4u support account has been created for you as an IT supporter at <strong>${escapeHtml(companyName)}</strong>. You'll triage feedback from your users about <strong>${escapeHtml(productName)}</strong> — resolve what you can locally, and escalate the rest to the product team.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:10px;padding:20px 24px;margin:0 0 24px;width:100%">
      <tr><td style="font-size:13px;color:#6b7280;padding-bottom:6px">Email</td></tr>
      <tr><td style="font-size:15px;font-weight:600;color:#0f172a;padding-bottom:14px">${escapeHtml(to)}</td></tr>
      <tr><td style="font-size:13px;color:#6b7280;padding-bottom:6px">Temporary password</td></tr>
      <tr><td style="font-size:15px;font-weight:600;color:#0f172a;font-family:'Courier New',Courier,monospace">${escapeHtml(password)}</td></tr>
    </table>
    ${ctaButton(loginUrl, "Sign in to your support queue")}
    <p style="margin:0;font-size:13px;color:#9ca3af">Please change your password after your first sign-in.</p>`;
  return sendEmail({
    kind: "supporter_invite",
    organizationId,
    to,
    subject: "Your support account is ready — ServiceDesk4u",
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `Hi ${name}, your ServiceDesk4u support account for ${companyName} (product: ${productName}) has been created.\nEmail: ${to}\nTemporary password: ${password}\nSign in at: ${loginUrl}`,
  });
}

// ── New item lands in a company's IT queue ───────────────────────────────────
export async function sendSupportQueueAlertEmail(
  to: string,
  firstName: string,
  title: string,
  typeLabel: string,
  productName: string,
  submitterName: string,
  url: string,
  organizationId?: string | null
) {
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">New ${typeLabel} in your support queue</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(firstName)}, ${escapeHtml(submitterName)} submitted <strong>${escapeHtml(title)}</strong> about <strong>${escapeHtml(productName)}</strong>. It's waiting in your company's support queue — resolve it locally or escalate it to the product team.</p>
    ${ctaButton(url, "Open support queue")}`;
  return sendEmail({
    kind: "support_queue_alert",
    organizationId,
    to,
    subject: `New ${typeLabel} in your queue — ${productName} — ServiceDesk4u`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `${submitterName} submitted "${title}" (${typeLabel}) about ${productName}. It's waiting in your support queue.`,
  });
}

// ── IT-tier stage update to the end user (acknowledged/investigating/escalated) ─
export async function sendSupportStatusEmail(
  to: string,
  submitterName: string,
  companyName: string,
  productName: string,
  rawTitle: string,
  statusLabel: string,
  copy: string,
  note: string | null,
  organizationId?: string | null
) {
  const name = defangLinks(submitterName);
  const title = defangLinks(rawTitle);
  const noteBlock = note
    ? `<div style="background:#f8fafc;border-left:3px solid #1f52d6;border-radius:0 6px 6px 0;padding:14px 16px;margin:0 0 16px">
      <p style="margin:0;font-size:14px;color:#374151"><strong>Note from support:</strong><br>${escapeAndLineBreak(note)}</p>
    </div>`
    : "";
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">Update on your feedback</h1>
    <p style="margin:0 0 8px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(name)}, your feedback <strong>${escapeHtml(title)}</strong> about <strong>${escapeHtml(productName)}</strong> is now: <strong>${escapeHtml(statusLabel)}</strong>.</p>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">${copy}</p>
    ${noteBlock}
    <p style="margin:0;font-size:13px;color:#9ca3af">This update comes from ${escapeHtml(companyName)}'s IT support team.</p>`;
  return sendEmail({
    kind: "support_status",
    organizationId,
    to,
    subject: `Feedback update — ${title} — ${productName}`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `Hi ${name}, your feedback "${title}" about ${productName} is now ${statusLabel}. ${copy}${note ? ` Note: ${note}` : ""}`,
  });
}

// ── IT support resolved the item locally — closes the loop with the end user ─
// confirmUrl is the same public confirm/reopen page the product tier uses,
// keyed by feedback id — null for the one-way "here's the fix" relay after an
// escalated item's already been closed (see notifySubmitterFixed), where
// there's no fresh verdict to collect.
export async function sendSupportResolutionEmail(
  to: string,
  submitterName: string,
  companyName: string,
  productName: string,
  rawTitle: string,
  note: string,
  confirmUrl: string | null,
  organizationId?: string | null
) {
  const name = defangLinks(submitterName);
  const title = defangLinks(rawTitle);
  const confirmButton = confirmUrl ? ctaButton(confirmUrl, "Review and confirm") : "";
  const footerLine = confirmUrl
    ? "Please confirm using the button above — you can also let us know if it isn't fixed yet."
    : "If this doesn't fix things for you, just reach out to your IT support team.";
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">Your feedback has been resolved</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(name)}, the IT support team at <strong>${escapeHtml(companyName)}</strong> has resolved your feedback <strong>${escapeHtml(title)}</strong> about <strong>${escapeHtml(productName)}</strong>.</p>
    <div style="background:#f8fafc;border-left:3px solid #1f52d6;border-radius:0 6px 6px 0;padding:14px 16px;margin:0 0 24px">
      <p style="margin:0;font-size:14px;color:#374151"><strong>Note from support:</strong><br>${escapeAndLineBreak(note)}</p>
    </div>
    ${confirmButton}
    <p style="margin:0;font-size:13px;color:#9ca3af">${footerLine}</p>`;
  return sendEmail({
    kind: "support_resolution",
    organizationId,
    to,
    subject: `Feedback resolved — ${title} — ${productName}`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `Hi ${name}, ${companyName}'s IT support resolved your feedback "${title}" about ${productName}. Note: ${note}${confirmUrl ? ` Confirm here: ${confirmUrl}` : ""}`,
  });
}

// ── An IT support lead routed a queue item to a teammate ────────────────────
export async function sendSupportItemAssignedEmail(
  to: string,
  firstName: string,
  title: string,
  companyName: string,
  productName: string,
  assignedByName: string,
  url: string,
  organizationId?: string | null
) {
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">A ticket has been assigned to you</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(firstName)}, ${escapeHtml(assignedByName)} assigned you <strong>${escapeHtml(title)}</strong> (about <strong>${escapeHtml(productName)}</strong>) in ${escapeHtml(companyName)}'s support queue.</p>
    ${ctaButton(url, "Open support queue")}`;
  return sendEmail({
    kind: "support_item_assigned",
    organizationId,
    to,
    subject: `Ticket assigned to you — ${title} — ServiceDesk4u`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `${assignedByName} assigned you "${title}" (about ${productName}) in ${companyName}'s support queue.`,
  });
}

// ── In-app support chat message, no super admin online to see it live ───────
export async function sendSupportChatOfflineAlertEmail(
  to: string,
  firstName: string,
  senderName: string,
  preview: string,
  url: string,
  organizationId?: string | null
) {
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">New support chat message</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(firstName)}, ${escapeHtml(senderName)} sent a message in the in-app support chat while no admin was online:</p>
    <div style="background:#f8fafc;border-left:3px solid #1f52d6;border-radius:0 6px 6px 0;padding:14px 16px;margin:0 0 24px">
      <p style="margin:0;font-size:14px;color:#374151">${escapeAndLineBreak(preview)}</p>
    </div>
    ${ctaButton(url, "Open support inbox")}`;
  return sendEmail({
    kind: "support_chat_alert",
    organizationId,
    to,
    subject: `New support message from ${senderName} — ServiceDesk4u`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `${senderName} sent a message in the in-app support chat while no admin was online: "${preview}". Reply at: ${url}`,
  });
}

// ── Escalation alert to the product owner's team ─────────────────────────────
export async function sendFeedbackEscalatedAlertEmail(
  to: string,
  firstName: string,
  title: string,
  typeLabel: string,
  productName: string,
  companyName: string,
  escalatedByName: string,
  severityLabel: string,
  note: string | null,
  url: string,
  organizationId?: string | null
) {
  const noteBox = note
    ? `<div style="background:#f8fafc;border-left:3px solid #1f52d6;border-radius:0 6px 6px 0;padding:14px 16px;margin:0 0 24px">
        <p style="margin:0;font-size:14px;color:#374151"><strong>Note from ${escapeAndLineBreak(escalatedByName)}:</strong><br>${escapeAndLineBreak(note)}</p>
      </div>`
    : "";
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">Feedback escalated to your team</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(firstName)}, ${escapeHtml(escalatedByName)} (IT support at <strong>${escapeHtml(companyName)}</strong>) escalated the ${typeLabel} <strong>${escapeHtml(title)}</strong> on <strong>${escapeHtml(productName)}</strong> — their team couldn't resolve it locally. Severity: <strong>${severityLabel}</strong>.</p>
    ${noteBox}
    ${ctaButton(url, "Open project")}`;
  return sendEmail({
    kind: "feedback_escalated",
    organizationId,
    to,
    subject: `Feedback escalated (${severityLabel}) — ${title} — ${productName}`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `${escalatedByName} (IT support at ${companyName}) escalated "${title}" (${typeLabel}) on ${productName}. Severity: ${severityLabel}.${note ? ` Note: ${note}` : ""}`,
  });
}

// ── The product team closed an item this supporter escalated ────────────────
// The true end user never sees product-team stage emails post-escalation — this
// tells the supporter it's done so they know to relay the fix themselves.
export async function sendFeedbackClosedSupporterEmail(
  to: string,
  firstName: string,
  companyName: string,
  productName: string,
  title: string,
  adminResponse: string | null,
  url: string,
  organizationId?: string | null
) {
  const noteBox = adminResponse
    ? `<div style="background:#f8fafc;border-left:3px solid #1f52d6;border-radius:0 6px 6px 0;padding:14px 16px;margin:0 0 24px">
        <p style="margin:0;font-size:14px;color:#374151"><strong>Note from the product team:</strong><br>${escapeAndLineBreak(adminResponse)}</p>
      </div>`
    : "";
  const body = `
    <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0f172a">Escalated feedback closed</h1>
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Hi ${escapeHtml(firstName)}, the product team closed <strong>${escapeHtml(title)}</strong> on <strong>${escapeHtml(productName)}</strong> — the item you escalated from <strong>${escapeHtml(companyName)}</strong>'s support queue.</p>
    ${noteBox}
    <p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.65">Your end user won't hear about this automatically — let them know it's fixed from your support queue.</p>
    ${ctaButton(url, "Open support queue")}`;
  return sendEmail({
    kind: "feedback_closed_supporter",
    organizationId,
    to,
    subject: `Closed — ${title} — ${productName}`,
    html: emailLayout(body, await resolveFooterEmail(organizationId)),
    text: `The product team closed "${title}" on ${productName} — the item you escalated from ${companyName}'s support queue.${adminResponse ? ` Note: ${adminResponse}` : ""} Let your end user know it's fixed from your support queue: ${url}`,
  });
}
