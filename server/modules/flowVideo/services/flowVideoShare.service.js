// modules/flowVideo/services/flowVideoShare.service.js
// Sharing a flow video with people who have no account, the way a file is shared:
//   restricted  only the people invited by email, each with a link of their own
//   anyone      everyone who has the video's link
// Either way the link is the key (no sign-in), so tokens are long and random, and
// the sharer can switch it off at any time: remove a person, or go back to
// "restricted". The sharer or the project's team lead decides, as for editing
// the video; the people who watch decide nothing and see only the video.
//
// What this can't do: the video file itself sits in storage at an address that is
// not secret, so it stops the page and the API, not someone who copies the file's
// address from the page. Treat a shared video as readable by whoever got the link.
const crypto = require("crypto");
const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { FlowVideoInviteRepository } = require("../repositories/flowVideoInvite.repository");
const { FlowVideoShotRepository } = require("../repositories/flowVideoShot.repository");
const { FlowVideoNarrationRepository } = require("../repositories/flowVideoNarration.repository");
const { FlowVideoService } = require("./flowVideo.service");
const { AppError } = require("../../../shared/errors/AppError");
const { ActivityService } = require("../../activity/services/activity.service");
const { mapLimit } = require("../../../shared/utils/mapLimit");
const { env } = require("../../../config/env");

// People one video can be shared with by email.
const MAX_INVITES_PER_VIDEO = 50;
// 24 random bytes: 192 bits, 32 URL-safe characters.
const TOKEN_BYTES = 24;
// Emails sent at the same time.
const SEND_CONCURRENCY = 5;

const newToken = () => crypto.randomBytes(TOKEN_BYTES).toString("base64url");
const isUniqueViolation = (err) => (err?.code ?? err?.driverError?.code) === "23505";
const nameOf = (actor) => [actor.firstName, actor.lastName].filter(Boolean).join(" ").trim() || actor.email || "Someone";

// The address a token opens: the web app's public watch page.
function watchUrl(token) {
  return `${String(env.appUrl).replace(/\/+$/, "")}/watch/${token}`;
}

class FlowVideoShareService {
  static Instance = new FlowVideoShareService();

  constructor(
    videoRepo = FlowVideoRepository.Instance,
    inviteRepo = FlowVideoInviteRepository.Instance,
    videoService = FlowVideoService.Instance,
    mailer = require("../../../shared/utils/mailer"),
    shotRepo = FlowVideoShotRepository.Instance,
    narrationRepo = FlowVideoNarrationRepository.Instance
  ) {
    this.narrationRepo = narrationRepo;
    this.videoRepo = videoRepo;
    this.inviteRepo = inviteRepo;
    this.videoService = videoService;
    this.mailer = mailer;
    this.shotRepo = shotRepo;
  }

  // ── The sharer's side ───────────────────────────────────────────────────────

  // Who the video is shared with: { video, invites }.
  async getSharing(actor, id) {
    const video = await this.videoService.findManageable(actor, id, "share");
    return this.stateOf(video);
  }

  // Turns the "anyone with the link" address on or off. Turning it off drops the
  // token, so the old address stays dead even if it is turned on again (that
  // makes a new one). Invited people keep their own links either way.
  async setLinkAccess(actor, id, access) {
    const video = await this.videoService.findManageable(actor, id, "share");
    if (video.shareAccess === access) return this.stateOf(video);

    const updated = await this.videoRepo.update(
      video.id,
      access === "anyone" ? { shareAccess: "anyone", shareToken: newToken() } : { shareAccess: "restricted", shareToken: null }
    );
    ActivityService.Instance.log(actor, {
      action: access === "anyone" ? "flow_video.link_enabled" : "flow_video.link_disabled",
      summary:
        access === "anyone"
          ? `Let anyone with the link watch flow video "${video.title}"`
          : `Stopped anyone with the link watching flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId },
    });
    return this.stateOf(updated);
  }

  // Shares the video with these people: each gets a link of their own by email.
  // Someone already invited is sent their link again. A failed email does not undo
  // the invite (the link can still be copied): { video, invites, results } where
  // results says, per address, whether the email went out.
  async invite(actor, id, { emails, message }) {
    const video = await this.videoService.findManageable(actor, id, "share");
    const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()))];

    const have = new Map((await this.inviteRepo.findByEmails(video.id, wanted)).map((i) => [i.email, i]));
    const fresh = wanted.filter((e) => !have.has(e));
    if (fresh.length && (await this.inviteRepo.countByVideo(video.id)) + fresh.length > MAX_INVITES_PER_VIDEO) {
      throw new AppError(`A video can be shared with at most ${MAX_INVITES_PER_VIDEO} people by email. Remove some first.`, 422);
    }

    const sender = nameOf(actor);
    const created = [];
    const results = await mapLimit(wanted, SEND_CONCURRENCY, async (email) => {
      let invite = have.get(email);
      if (!invite) {
        try {
          invite = await this.inviteRepo.create({ flowVideoId: video.id, email, token: newToken(), invitedById: actor.id });
          created.push(email);
        } catch (err) {
          // Invited a moment ago from another tab: that row is the one.
          if (!isUniqueViolation(err)) throw err;
          invite = (await this.inviteRepo.findByEmails(video.id, [email]))[0];
          if (!invite) throw err;
        }
      }
      return { email, emailed: await this.deliver(actor, sender, video, invite, message) };
    });

    if (created.length) {
      ActivityService.Instance.log(actor, {
        action: "flow_video.shared",
        summary: `Shared flow video "${video.title}" with ${created.join(", ").slice(0, 300)}`,
        entityType: "flow_video",
        entityId: video.id,
        metadata: { projectId: video.projectId, emails: created },
      });
    }
    return { ...(await this.stateOf(video)), results };
  }

  // Sends one person their link again. Resolves true when the email went out.
  async resend(actor, id, inviteId) {
    const video = await this.videoService.findManageable(actor, id, "share");
    const invite = await this.findInviteOf(video, inviteId);
    return this.deliver(actor, nameOf(actor), video, invite, undefined);
  }

  // Takes one person's access away: their link stops working at once.
  async removeInvite(actor, id, inviteId) {
    const video = await this.videoService.findManageable(actor, id, "share");
    const invite = await this.findInviteOf(video, inviteId);
    await this.inviteRepo.delete(invite.id);
    ActivityService.Instance.log(actor, {
      action: "flow_video.share_revoked",
      summary: `Stopped sharing flow video "${video.title}" with ${invite.email}`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, email: invite.email },
    });
    return this.stateOf(video);
  }

  // ── The viewer's side (no account) ──────────────────────────────────────────

  // What a link opens: { video, sharedBy }. One answer for every way a link can be
  // wrong (made up, a person removed, the link turned off, the video deleted), so
  // it tells nobody which. An invited person's visit is counted.
  async open(token) {
    const invite = await this.inviteRepo.findByToken(token);
    const video = invite ? await this.videoRepo.findById(invite.flowVideoId) : await this.videoRepo.findByShareToken(token);
    if (!video) throw new AppError("This link isn't available", 404);

    if (invite) this.inviteRepo.recordView(invite.id).catch((e) => console.error("[flow-video] couldn't count a view:", e.message));
    const sharedBy = (invite && invite.invitedByName) || (await this.videoRepo.findSharerName(video.id));
    // The transcript goes with the video: it is what is said in it, and the sharer
    // can read and edit it before sending the link.
    const transcript = await this.videoRepo.findTranscript(video.id);
    // So does the user flow written from it, if there is one (without the team's notes: see the DTO).
    const userFlow = await this.videoRepo.findUserFlow(video.id);
    // And the screenshots taken at each click, if it was recorded with them.
    const shots = await this.shotRepo.findByVideo(video.id);
    // And the AI voices it can be heard in, if the team recorded any.
    const narrations = await this.narrationRepo.findPlayableByVideo(video.id);
    return { video, sharedBy, transcript, userFlow, shots, narrations };
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  async stateOf(video) {
    return { video, invites: await this.inviteRepo.findByVideo(video.id) };
  }

  async findInviteOf(video, inviteId) {
    const invite = await this.inviteRepo.findById(inviteId);
    if (!invite || invite.flowVideoId !== video.id) throw new AppError("That person isn't on this video's list", 404);
    return invite;
  }

  // Emails the person their link; true when it went out.
  async deliver(actor, sender, video, invite, message) {
    try {
      await this.mailer.sendFlowVideoSharedEmail(invite.email, sender, video.title, message || "", watchUrl(invite.token), actor.organizationId);
      await this.inviteRepo.markSent(invite.id);
      return true;
    } catch (err) {
      console.error(`[flow-video] couldn't email a share link to ${invite.email}:`, err.message);
      return false;
    }
  }
}

module.exports = { FlowVideoShareService, MAX_INVITES_PER_VIDEO, watchUrl };
