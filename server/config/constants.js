// config/constants.js
// Shared enum values mirrored across entities, schemas, and DTOs.

const UserRole = Object.freeze({
  SUPERADMIN: "superadmin", // the developer/platform owner
  ADMIN: "admin", // the company admin who registered the account
  USER: "user", // a member added by the company admin
  // External IT supporter belonging to a client company that uses one of the
  // org's products. Sees only their company's feedback queue (/support) —
  // locked out of projects, dashboards, and triage.
  IT_SUPPORT: "it_support",
});

// Role a user holds inside a single project (distinct from their app-wide UserRole).
// team_lead sees every suite/case in the project; member only sees what they're assigned.
const ProjectMemberRole = Object.freeze({
  MEMBER: "member",
  TEAM_LEAD: "team_lead",
});

const TestCasePriority = Object.freeze({
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
});

const TestCaseStatus = Object.freeze({
  DRAFT: "Draft",
  ACTIVE: "Active",
  DEPRECATED: "Deprecated",
});

const RunStatus = Object.freeze({
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
});

const ResultStatus = Object.freeze({
  PASS: "pass",
  FAIL: "fail",
  BLOCKED: "blocked",
  SKIPPED: "skipped",
});

const AuthProvider = Object.freeze({
  LOCAL: "local",
  GOOGLE: "google",
});

const OtpType = Object.freeze({
  VERIFY_EMAIL: "verify_email",
  RESET_PASSWORD: "reset_password",
});

// External feedback submitted through a project's public form.
const FeedbackType = Object.freeze({
  FEATURE_REQUEST: "feature_request",
  BUG: "bug",
  COMPLAINT: "complaint",
  COMPLIMENT: "compliment",
});

// The name stored for someone who left theirs blank — the WhatsApp widgets make
// name and email optional, and a blank email is stored as "".
const ANONYMOUS_SUBMITTER = "Anonymous";

// Where a ticket came in from. WHATSAPP = logged by a WhatsApp widget (the
// embeddable one or ServiceDesk4u's own in-app one) just before it handed the
// person off to WhatsApp — the conversation itself continues there.
const FeedbackChannel = Object.freeze({
  WEB_FORM: "web_form",
  WHATSAPP: "whatsapp",
  // A customer's report from the ServiceDesk4u browser extension, no account.
  EXTENSION: "extension",
});

// Lifecycle of external feedback — the submitter is emailed at every stage.
// No submitter-confirmation gate: the ticket's conversation thread is how
// they flag a resolution that didn't actually hold.
const FeedbackStatus = Object.freeze({
  LOGGED: "logged",
  ACKNOWLEDGED: "acknowledged",
  ASSIGNED: "assigned",
  INVESTIGATING: "investigating",
  RESOLVED: "resolved",
  CLOSED: "closed",
  // A side state, not a stage: work is on hold and can be picked up again. It is
  // deliberately last so that the order of the stages above is unchanged, and the
  // service leaves it out of the stage sequence (see FEEDBACK_STATUS_ORDER).
  PAUSED: "paused",
});

// Lifecycle of a feedback item within a client company's IT support queue —
// the end user is emailed at every stage change, mirroring the product flow.
// Null on direct (project-token) submissions. Strictly ordered progression
// logged → acknowledged → investigating, then one of two terminal outcomes:
// resolved (fixed locally) or escalated (handed to the product team — the only
// state visible to the product owner's triage).
const SupportStatus = Object.freeze({
  LOGGED: "logged",
  ACKNOWLEDGED: "acknowledged",
  INVESTIGATING: "investigating",
  RESOLVED: "resolved",
  ESCALATED: "escalated",
});

// Set by IT support when they escalate an item — tells the product team how
// urgent it is. Null until escalated; never set on direct submissions.
const FeedbackSeverity = Object.freeze({
  LOW: "low",
  MEDIUM: "medium",
  HIGH: "high",
  CRITICAL: "critical",
});

const NotificationType = Object.freeze({
  PROJECT_MEMBER_ADDED: "project_member_added",
  FEEDBACK_NEW: "feedback_new",
  FEEDBACK_ASSIGNED: "feedback_assigned",
  FEEDBACK_CONFIRMED: "feedback_confirmed",
  // The product team closed an item the IT supporter escalated — tells them
  // to relay the fix to their end user.
  FEEDBACK_CLOSED_SUPPORTER: "feedback_closed_supporter",
  // An IT support lead routed a queue item to a teammate.
  SUPPORT_ITEM_ASSIGNED: "support_item_assigned",
  // A new message landed in a ticket's comment thread — staff notified when
  // the submitter writes, the submitter emailed (no in-app inbox) when staff writes.
  FEEDBACK_COMMENT: "feedback_comment",
  // A staff member @mentioned another staff member in a ticket's thread —
  // the submitter has no account and can't mention or be mentioned.
  FEEDBACK_MENTION: "feedback_mention",
  TEST_ASSIGNED: "test_assigned",
  RUN_COMPLETED: "run_completed",
  FEATURE_REQUEST_STATUS_CHANGED: "feature_request_status_changed",
  FEATURE_REQUEST_COMMENT: "feature_request_comment",
  FEATURE_REQUEST_NEW: "feature_request_new",
  FEATURE_REQUEST_ASSIGNED: "feature_request_assigned",
  BUG_REPORTED: "bug_reported",
  BUG_ASSIGNED: "bug_assigned",
  BUG_STATUS_CHANGED: "bug_status_changed",
  // A new message landed in a bug's conversation thread.
  BUG_COMMENT: "bug_comment",
  // Someone @mentioned this user in a bug's conversation thread.
  BUG_MENTION: "bug_mention",
  // Someone @mentioned this user in a feature request's conversation thread.
  FEATURE_REQUEST_MENTION: "feature_request_mention",
  // In-app support chat: a user messaged the super admins, or a super admin replied.
  SUPPORT_CHAT_MESSAGE: "support_chat_message",
  SUPPORT_CHAT_REPLY: "support_chat_reply",
  // A website visitor messaged a project's embedded live-chat widget.
  LIVE_CHAT_MESSAGE: "live_chat_message",
  // IT requests (modules/serviceDesk): an approver has a decision to make,
  // a request landed in the IT queue, or something changed on a request
  // the recipient raised, is assigned or is waiting on.
  SERVICE_REQUEST_APPROVAL: "service_request_approval",
  SERVICE_REQUEST_QUEUED: "service_request_queued",
  SERVICE_REQUEST_UPDATE: "service_request_update",
  // An approval or fulfilment ran past its service level (the sweeper).
  SERVICE_REQUEST_ESCALATED: "service_request_escalated",
  // A ticket, bug or feature request ran past its SLA target (modules/sla sweeper).
  SLA_ESCALATED: "sla_escalated",
  // A paid plan or trial is about to end, or has (modules/subscription).
  PLAN_REMINDER: "plan_reminder",
});

// Lifecycle of an in-app support-chat conversation.
const SupportChatStatus = Object.freeze({
  OPEN: "open",
  CLOSED: "closed",
});

// Lifecycle of a live-chat conversation between a website visitor (via the
// embeddable widget) and a project's staff — shown to the visitor so they
// know where their request stands, same idea as FeedbackStatus. NEW/IN_PROGRESS
// are system-driven (see LiveChatService's status transitions on reply/assign);
// RESOLVED/CLOSED are staff-set. "Active" (bindable to the widget's current
// thread — see findActiveByVisitor) means anything except CLOSED: a visitor
// messaging again after RESOLVED reopens the same thread to IN_PROGRESS,
// while CLOSED is the one true terminal state — a new message after that
// starts a fresh conversation.
const LiveChatStatus = Object.freeze({
  NEW: "new",
  IN_PROGRESS: "in_progress",
  RESOLVED: "resolved",
  CLOSED: "closed",
});

const FeatureRequestStatus = Object.freeze({
  NEW: "new",
  UNDER_REVIEW: "under_review",
  PLANNED: "planned",
  IN_PROGRESS: "in_progress",
  READY_FOR_REVIEW: "ready_for_review",
  DONE: "done",
  REJECTED: "rejected",
  // On hold. Like rejected, not a stage in the sequence: it is entered from an
  // open stage and left again for the stage it was paused from, or later.
  PAUSED: "paused",
});

const BugSeverity = Object.freeze({
  TRIVIAL: "Trivial",
  MINOR: "Minor",
  MAJOR: "Major",
  CRITICAL: "Critical",
});

const BugPriority = Object.freeze({
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
});

const BugStatus = Object.freeze({
  OPEN: "Open",
  IN_PROGRESS: "In Progress",
  FIXED: "Fixed",
  VERIFIED: "Verified",
  CLOSED: "Closed",
  REOPENED: "Reopened",
  // On hold. Entered from an open status, left again for the status it was
  // paused from, or later (see bug.service assertValidStatusTransition).
  PAUSED: "Paused",
});

// The three kinds of ticket that can be linked to one another (see modules/ticketLink).
const TicketType = Object.freeze({
  BUG: "bug",
  FEATURE_REQUEST: "feature_request",
  FEEDBACK: "feedback",
});

// How two tickets relate. `related` is symmetric ("these touch the same thing");
// `duplicate` is directional — the source is a repeat of the target (the original).
const TicketLinkType = Object.freeze({
  RELATED: "related",
  DUPLICATE: "duplicate",
});

module.exports = {
  UserRole,
  ProjectMemberRole,
  FeedbackType,
  ANONYMOUS_SUBMITTER,
  FeedbackChannel,
  FeedbackStatus,
  SupportStatus,
  FeedbackSeverity,
  TestCasePriority,
  TestCaseStatus,
  RunStatus,
  ResultStatus,
  AuthProvider,
  OtpType,
  NotificationType,
  SupportChatStatus,
  LiveChatStatus,
  FeatureRequestStatus,
  BugSeverity,
  BugPriority,
  BugStatus,
  TicketType,
  TicketLinkType,
  enums: {
    userRole: Object.values(UserRole),
    projectMemberRole: Object.values(ProjectMemberRole),
    feedbackType: Object.values(FeedbackType),
    feedbackChannel: Object.values(FeedbackChannel),
    feedbackStatus: Object.values(FeedbackStatus),
    supportStatus: Object.values(SupportStatus),
    feedbackSeverity: Object.values(FeedbackSeverity),
    testCasePriority: Object.values(TestCasePriority),
    testCaseStatus: Object.values(TestCaseStatus),
    runStatus: Object.values(RunStatus),
    resultStatus: Object.values(ResultStatus),
    authProvider: Object.values(AuthProvider),
    otpType: Object.values(OtpType),
    notificationType: Object.values(NotificationType),
    supportChatStatus: Object.values(SupportChatStatus),
    liveChatStatus: Object.values(LiveChatStatus),
    featureRequestStatus: Object.values(FeatureRequestStatus),
    bugSeverity: Object.values(BugSeverity),
    bugPriority: Object.values(BugPriority),
    bugStatus: Object.values(BugStatus),
    ticketType: Object.values(TicketType),
    ticketLinkType: Object.values(TicketLinkType),
  },
};
