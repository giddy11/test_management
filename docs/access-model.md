# Access model — ServiceDesk4u

**Status:** Phase 2 deliverable (design, for review before implementation).
**Date:** 2026-09-20
**Input:** `docs/access-audit.md`

> **Roles are convenience; permissions are what the server actually checks.**
>
> Hiding a control in this app is a courtesy, not a lock. The API re-checks every one of
> these permissions on every request.

---

## 1. Principles

1. **Permissions are the unit of enforcement.** Roles are named bundles of permissions and
   nothing more. No application code may branch on a role name; it branches on
   `can(actor, 'role.manage')`.
2. **Permission codes are `resource.action`**, lowercase, single dot.
3. **Deny by default.** A route with no declared permission fails closed with 403. A route
   that is deliberately public declares that explicitly (`publicRoute(...)`), so the absence of a
   declaration is always a bug, never a policy.
4. **Separation of duties.** Whoever records a result is not automatically whoever amends it.
   Whoever reports a defect is not automatically whoever verifies the fix. Whoever operates a
   queue is not automatically whoever configures it.
5. **Permissions say what kind of thing you may touch; scoping says which rows.** Both are
   enforced on the server. Section 7 defines the scoping rule for every role.
6. **Every permission in the catalog is checked somewhere.** A permission the server
   never consults promises a capability that does not exist, which is exactly the
   confusion this model is meant to remove. Five candidates were cut for this reason:
   `organisation.read`, `organisation.manage` (no organisation-profile endpoint exists),
   `integration.manage` (its route has no principal — see G1), `notification.send`
   (notifications are side effects, never a request) and `settings.manage` (its only
   subject, the support-chat toggle, is a single global row and so belongs to
   `supportchat.manage`). `roleMatrix.spec.js` fails the build if a new one appears.
   A further 56 permissions were removed because the *project* now decides them
   (principle 7): 53 at first, then `company.read`, `company.manage` and
   `supporter.manage`, once it was clear that a client company belongs to a project.
7. **Working inside a project is decided by the person's role in that project.** The
   platform catalog says who may see, export and create projects and manage people; it
   says nothing about suites, runs, bugs, tickets or chat. Those follow `member` /
   `team_lead` on the project, so there is one place to look for each question.
8. **The vendor and its customers are different principals.** The platform owner runs
   the platform; an organisation administrator runs one workspace. Neither inherits the
   other's controls, and no assignable role carries a platform-only permission.
9. **Organisation isolation is not a permission.** Every query is scoped to
   `actor.organizationId` (or `clientCompanyId`) *before* permissions are considered. No
   permission can grant cross-organisation access; only the wildcard super role bypasses it.

---

## 2. Permission catalog — 41 permissions in 8 categories

> Generated from `server/modules/access/catalog/permissions.catalog.js`, which is the
> single source the seed, the resolver and the tests all read. If this table and the
> code disagree, the code is right.

**Only platform-level permissions live here.** Everything about working *inside* a
project — suites, cases, runs, results, bugs, feature requests, tickets, live chat, and
editing, deleting or staffing a project — is decided by the person's **role in that
project** (`project_members.role`), not by anything in this catalog. That includes a
project's client companies and their supporters. See section 5.

Legend: ⚠ = carries a warning note shown in the role editor.

### 2.1 Organisation & platform — 3
*Workspace-wide configuration and the platform controls behind it.*

| Code | Label | Description |
|---|---|---|
| `audit.read` | View activity log | Read the organisation's activity log. |
| `platform.read` ⚠ | View all organisations | Cross-organisation overview. **Warning: reads data across every organisation.** |
| `emaillog.read` ⚠ | View email log | See every email the platform sent, tried to send or skipped, and which mail provider handled it. Message text is never stored. **Warning: shows recipients across every organisation.** |

### 2.2 Roles & people — 7
*Who is on the team, and what they are allowed to do.*

| Code | Label | Description |
|---|---|---|
| `role.read` | View roles | See roles and their permission sets. |
| `role.manage` ⚠ | Manage roles | Create, edit and delete roles. **Warning: can grant any permission.** |
| `role.assign` ⚠ | Assign roles | Give a user a role. **Warning: can give any user any role.** |
| `user.read` | View team members | List and view team members. |
| `user.create` | Add team members | Create a team member account. |
| `user.update` | Edit team members | Edit a team member's details. |
| `user.delete` ⚠ | Remove team members | Remove a team member from the organisation. **Warning: removes the person's access immediately.** |

### 2.3 Projects — 4
*Who can see, export and create projects. What someone can DO inside a project is set by their role in that project.*

| Code | Label | Description |
|---|---|---|
| `project.read` | View projects | See projects and their details. |
| `project.readall` | View all projects | See every project in the organisation, not only your own. |
| `project.manageall` ⚠ | Manage all projects | Create projects, and act as team lead on every project in the organisation. **Warning: full control of every project, including deleting it.** |
| `project.export` | Export projects | Download a project or suite as a spreadsheet. |

### 2.4 Support desk — 7
*The queue a client company's own IT supporters work, and how it is routed.*

| Code | Label | Description |
|---|---|---|
| `supportqueue.read` | View support queue | See the client company's ticket queue. |
| `supportqueue.update` | Advance queue items | Move an item through logged, acknowledged and investigating. |
| `supportqueue.assign` | Route queue items | Assign an item to a teammate. |
| `supportqueue.resolve` | Resolve queue items | Close an item fixed locally. |
| `supportqueue.escalate` | Escalate to the product team | Hand an item over with a severity. |
| `supportqueue.send` | Notify submitters | Email the end user about their item. |
| `company.autoassign` | Configure auto-assign | Set how incoming queue items are routed within a client company. |

**Client companies and their supporters are not here.** A company belongs to a project
(`client_companies.project_id`), so creating, editing or deleting one, rotating its ticket
form link, designating its primary lead and rostering its supporters are the project's team
lead's call — or a holder of `project.manageall`. `company.read`, `company.manage` and
`supporter.manage` were retired for that reason. What stays is the one thing that belongs to
the company itself, how *its* queue is routed, which is why no product-team role holds it.

### 2.5 Platform inbox & broadcasts — 7
*The in-app support inbox and messages sent to every user — the platform owner's, not any one organisation's.*

| Code | Label | Description |
|---|---|---|
| `supportchat.read` | View support chat inbox | Read in-app conversations with the platform team. |
| `supportchat.send` | Reply in support chat | Respond in an in-app support conversation. |
| `supportchat.manage` | Manage support chat | Close conversations, and turn the platform-wide support chat on or off. |
| `announcement.manage` | Manage announcements | Write, publish and delete product announcements. |
| `banner.publish` ⚠ | Broadcast site banner | Show a banner to everyone on the platform. **Warning: shown to every user on the platform.** |
| `subscription.manage` ⚠ | Manage organisation plans | Set which plan each organisation is on, record offline payments, and choose what each plan includes. **Warning: turns features on or off for whole organisations.** |
| `pricing.manage` ⚠ | Edit landing page pricing | Change the plans, prices and features shown on the public landing page. **Warning: shown to every visitor of the public website.** |

### 2.6 Reporting & analytics — 5
*Management reporting.*

| Code | Label | Description |
|---|---|---|
| `dashboard.read` | View dashboard | See the dashboard overview and recent runs. |
| `analytics.read` | View analytics | Organisation-wide breakdowns of bugs, requests and throughput. |
| `analytics.team` | View team performance | Per-person performance reporting. |
| `sla.read` | View SLA reports | See SLA attainment and ticket timings. |
| `sla.configure` | Configure SLA targets | Change the SLA rules the whole organisation is measured against. |

### 2.7 AI assistance — 4
*AI drafting, and the provider API keys it runs on. Which bug, request or IT request someone may
draft for is still decided by their access to it, in the service.*

| Code | Label | Description |
|---|---|---|
| `ai.use` | Use AI drafting | Bug and feature-request drafts, IT request suggestions and IT request triage. Nothing is saved until the person reviews it. |
| `ai.ownkey` | Use my own AI key | Save a personal provider key, used instead of the organisation's. |
| `ai.managekeys` ⚠ | Manage the organisation's AI keys | Add, change and remove the keys everyone uses. **Warning: usage is billed to the organisation's provider account.** |
| `ai.managecredits` | Manage AI credits | Set what each AI feature costs on the organisation's key, and give people credits. |

### 2.8 IT requests — 5
*A module of its own (`modules/serviceDesk`), separate from testing. Approving a request is
deliberately **not** a permission: you approve because a catalog item or approval policy names
you, checked in the service (and limited by your approver group's authority).*

| Code | Label | Description |
|---|---|---|
| `servicerequest.create` | Submit IT requests | Ask IT for software, hardware, accounts and access, and follow your own requests. |
| `servicedesk.work` | Work the IT request queue | See every submitted request; assign, start, fulfil, cancel; internal notes; identity checks. |
| `servicedesk.report` | View IT request reports | Service-level attainment, overdue work and throughput. |
| `servicedesk.manage` ⚠ | Set up IT requests | Turn the module on or off; the catalog, approval policies, approver groups, line managers and service levels. **Warning: decides who approves each kind of request.** |

### 2.9 The wildcard

| Code | Label | Description |
|---|---|---|
| `*` | All permissions | Implies every permission in the catalog, including permissions added later. Held only by the locked Super administrator role. |

---

## 3. Roles

Every role is **built-in** (fixed name, not deletable, permission set still editable) or
**custom** (fully editable and deletable, only when it has zero members). Built-in roles show
a **Built-in** badge and the note:

> A built-in role. Its name is fixed, but you can still change what it may do.

| Role | Kind | Permissions | Replaces |
|---|---|---:|---|
| Super administrator | built-in, **locked** | `*` | `superadmin` |
| Organisation administrator | built-in | 25 | `admin` |
| Test lead | built-in | 9 | `user` who leads a project (`project_members.role = team_lead`) |
| QA engineer | built-in | 7 | `user` |
| Tester | built-in | 6 | — (new) |
| Support lead | built-in | 9 | `it_support` + `is_support_lead` |
| Employee | built-in | 2 | — (new: IT requests only) |
| IT service agent | built-in | 4 | — (new: IT requests only) |

**QA manager, Support manager, Support agent and Viewer are not built-in.** They were in the
first release and were dropped as unnecessary. An organisation that had them keeps them as ordinary
**custom roles** — same members, same permissions — which an admin can edit or delete once
empty (see *Retired built-in roles* under Seeding). A manager-style split for a new
organisation is a custom role away.

**A supporter who is not a lead has no built-in role.** Support lead is the only built-in role
carrying `supportqueue.*`, so an `it_support` account that is not a lead has no permissions
until an admin assigns a role.

Organisation administrators do not hold `supportqueue.*` themselves, which the no-escalation
rule would ordinarily read as "cannot grant it" — and at first did, which meant every client
company's support lead had to be assigned by the vendor. **Assigning the built-in Support lead
role is an exception** (section 6): the bundle is the catalog's design, not something the
administrator authored, and they gain nothing themselves by handing it to someone else.
**Building a role that carries the queue permissions is still a super administrator's job** —
the exception is for assigning the existing built-in role exactly as the catalog defines it,
not for authoring a new one that also carries them.

### 3.1 Super administrator — locked
One wildcard permission, `*`. Shown with a lock icon. Cannot be edited, renamed,
deleted, or have its permissions changed through the UI or the API. This is the platform
owner.

It is the vendor's role, not the customer's, so it is **hidden from everyone but a super
administrator**: it is absent from an organisation administrator's role list, and fetching,
cloning or assigning it by id returns 404, as for another organisation's role.

### 3.2 Organisation administrator — 25
Everything inside one customer's workspace, and nothing outside it.

This is **not** "every permission in the catalog". ServiceDesk4u is multi-tenant, so
"administrator" means two different principals, and the catalog keeps them apart:

- **Platform-only** — `platform.read`, `emaillog.read`, `announcement.manage`, `banner.publish`,
  `pricing.manage`, `subscription.manage`, `supportchat.read` / `.send` / `.manage`:
  cross-organisation reporting, the email log, product announcements, the site banner, the landing
  page pricing, organisation plans and offline payments, and the in-app inbox customers write *to*. These
  belong to the vendor. They are reachable only through the locked super
  administrator's wildcard and are held by no assignable role.
- **Support-desk-only** — `supportqueue.*` and `company.autoassign`: an external client
  company's own queue. The product team sees one of their tickets only once it is
  escalated, and then as an ordinary project ticket, by role in that project.

Defining this role as "all permissions" put the vendor's controls into every customer
admin's sidebar. `roleMatrix.spec.js` now fails the build if either boundary is crossed.

It is the **only** role holding `project.manageall`, which makes its holders act as team
lead on every project in the organisation (section 5).

```
audit.read, role.read, role.manage, role.assign, user.read, user.create,
user.update, user.delete, project.read, project.readall, project.manageall,
project.export, dashboard.read, analytics.read, analytics.team, sla.read,
sla.configure, ai.use, ai.ownkey, ai.managekeys, ai.managecredits,
servicerequest.create, servicedesk.work, servicedesk.report, servicedesk.manage
```

### 3.3 Test lead — 9
Exports projects and sees analytics and SLA reporting. What they can do *inside* a
project comes from their role in that project (section 5), not from this list. Can use AI
drafting and submit IT requests.

```
user.read, project.read, project.export, dashboard.read, analytics.read,
sla.read, ai.use, ai.ownkey, servicerequest.create
```

### 3.4 QA engineer — 7
Works in the projects they belong to and can export them. What they can do in each
comes from their role there.

```
user.read, project.read, project.export, dashboard.read, ai.use, ai.ownkey,
servicerequest.create
```

### 3.5 Tester — 6
Works in the projects they belong to. What they can do in each comes from their role
there. A QA engineer without the export permission.

```
user.read, project.read, dashboard.read, ai.use, ai.ownkey, servicerequest.create
```

### 3.6 Support lead — 9
The IT support lead at a client company. Sees only their own company's queue. They manage
their own company's roster because they are its support lead (`users.is_support_lead`),
which the service checks — not through a permission.

```
supportqueue.read, supportqueue.update, supportqueue.assign,
supportqueue.resolve, supportqueue.escalate, supportqueue.send,
company.autoassign, audit.read, sla.read
```

### 3.7 Employee — 2
Asks IT for things and follows their own requests. Holds no `project.read`, so someone with
only this role never sees testing; they land on the IT request portal. `ai.use` is for
"Describe what you need" on the portal.

```
servicerequest.create, ai.use
```

### 3.8 IT service agent — 4
Works the organisation's IT request queue and sees its reports. `ai.use` is for the advisory
AI triage. Setting up the catalog is not part of this role.

```
servicerequest.create, servicedesk.work, servicedesk.report, ai.use
```

> **Test lead, QA engineer and Tester are now nearly the same role.** With the project-
> level permissions gone, they differ only in project export and analytics / SLA
> reporting (9, 7 and 6 permissions). The distinction that used to justify them now
> lives on the project (`team_lead` vs `member`). Retiring two of them, as QA manager,
> Support manager, Support agent and Viewer were retired, is an open decision (section 10).

---

## 4. Separation of duties, spelled out

These splits are **project-level**. A person is a `member` (takes part), a `team_lead`
(manages) or, for someone with org-wide read who is not on the project, a read-only `viewer`
— see section 5. Holders of `project.manageall` are team lead everywhere.

| Workflow | Takes part (member) | Decides (team lead) |
|---|---|---|
| Test cases | read; add notes and attachments | create, edit, delete, assign, activate, retire; manage suites; bulk import |
| Test runs | start a run; record results on cases assigned to them; complete a run | reopen a completed run; delete a run or result; **amend a result on a closed run (audited)** |
| Defects | report a bug; on a bug they reported: correct the report, change its status (verify, close, reopen)\* | triage (severity, priority, assignee, fix order); change any bug's status; delete |
| Feature requests | raise, vote, comment; on a request they submitted: correct the write-up, change its status\* | edit, change status (planned / done / rejected), respond, assign, prioritise, delete; delete other people's comments |
| Customer tickets | work a ticket assigned to them, through to closed; comment | reassign; delete; rotate the project's public form link |
| Live chat | reply in a conversation assigned to them | assign, close, change settings, rotate the widget link |
| Client companies | — | create, edit, delete a company; rotate its ticket form link; roster its supporters; designate the primary lead |
| The project | — | edit it, delete it, change who is on it |
| Support queue (external) | `supportqueue.update` — Support lead, or a custom supporter role | `supportqueue.assign` — Support lead only; `supportqueue.escalate` hands over to the product team |

Two hard splits remain:

- **Configuration is confined to administrators.** `sla.configure`, `role.manage`,
  `role.assign` and `project.manageall` are held by no engineering role.
- **The customer-facing surface is split from the engineering surface.** External support
  roles hold no `project.read`, which is what keeps them out of every project-level route.

**What this gives up.** The old platform catalog could say "whoever reports a bug cannot
verify it" (`bug.create` without `bug.verify`), "whoever writes a case cannot activate it"
(`testcase.create` without `testcase.approve`), and separate closing a run from editing it.
Two project tiers cannot express those, and by default the reporter split is given up on
purpose: whoever reported a bug or submitted a feature request may move its status
themselves, member or team lead alike, so they can confirm and close their own issue.

\* Each organisation decides this for itself. An administrator holding `role.manage` can
switch it off on the Roles & access tab ("Let reporters change the status of what they
reported", stored in `access_settings`, on when no row exists), and status goes back to the
team lead alone. It is a setting rather than a permission because it depends on who the
person is to the record (its reporter), not on a role they hold. Either way, severity,
priority, assignee and fix order stay lead-only, because they drive the SLA and the team's
work order, and a read-only `viewer` can't change anything. If a finer split is wanted later,
the place to add it is a richer set of *project* roles, not this catalog.

---

## 5. Record-level scoping rules

Permissions decide *what kind of thing* you may touch. Scoping decides *which rows*. Scoping
is enforced in repository queries and service guards, **never in the UI**. The existing
scoping layer (`ProjectService.assertAccess`, `SlaService.scopeFor`, client-company filters)
is kept intact and sits *below* the permission check.

The scoping questions themselves are answered by named helpers in
`server/shared/access/scope.js`, so "what an actor can see" is still derived from role data
rather than a role name:

| Helper | Answers |
|---|---|
| `seesAllProjects(actor)` | `project.readall` — every project in the organisation, or only your own. This is what `actor.role === UserRole.USER` used to express. |
| `isExternalSupporter(actor)` | Has a `client_company_id`, i.e. sits on the customer side of the boundary. |
| `isOrphanedSupporter(actor)` | Works a support queue but has no company attached — a broken account, denied outright rather than scoped to the organisation. |
| `seesOrganisationAnalytics(actor)` | `analytics.read` — organisation-wide reporting, or only your own slice. |
| `isAdministrativeAudience(actor)` | Counts as an admin for "admins only" broadcasts. Not an authorisation check. |

These are never a substitute for a permission check: the route's `requirePermission` has
already run by the time any of them is called.

### Global search

Global search (`GET /api/v1/search`) is the one read that crosses every record type at
once, so it is also the one place where a scoping mistake leaks the *existence* of a
record rather than its contents. It is gated on `project.read` at the route — which is
what keeps an external supporter out, since no support role holds it — and every branch
of its query is joined to a single `accessible` CTE: the projects the actor may open,
using the same membership-or-assignment clause as `ProjectRepository.fetchPaginated`.
Nothing in the result set can therefore come from a project the actor could not already
open directly. Tickets additionally repeat `FeedbackService.assertVisibleToOrg`'s rule,
so an item still sitting in a client company's own IT queue stays invisible to the
product organisation here too.

### Project-level roles

What a person can do **inside a project** is decided by their role in that project, resolved
by `ProjectService.getProjectRole`:

| Tier | Who | May |
|---|---|---|
| `lead` | anyone recorded as `team_lead` on the project — **and every holder of `project.manageall`, on every project in the organisation** | everything a member may, plus manage: cases and suites, assignment, deleting, triage and decisions, ticket and live-chat management, public links, client companies and their supporters, and the project itself |
| `member` | a project member; or anyone assigned a test case in it (legacy access, kept) | take part: run tests, record results on their own cases, report bugs, raise / vote / comment on feature requests, add notes and attachments |
| `viewer` | anyone with `project.readall` who is **not** on the project — no built-in role is this now (the Viewer role was retired), but a custom role can be | read only |
| *none* | everyone else | nothing — 403 |

Two layers enforce it, on purpose:

1. **The route** declares `requireProjectAccess(reason)`, which checks `project.read` and
   nothing else. That is what keeps an external supporter (who holds no `project.read`)
   out of the whole product surface now that routes no longer name a role.
2. **The service** decides per project: `getProject` for access, `assertCanContribute` for
   taking part, `assertCanManageProject` for managing. `roleMatrix.spec.js` pins the route
   layer for every project-level route; the service layer is covered by the service specs,
   including that a read-only viewer is turned away from every write path.

**Why `project.manageall` exists at all.** Two things cannot be project-level: *creating* a
project (there is no project yet to hold a role in) and *managing one you are not on* — a
project whose lead has left would otherwise be unmanageable for ever. It is the platform
counterpart of `project.readall`, and only the Organisation administrator holds it by default.

**Gaps this closed.** `updateProject`, `deleteProject`, `setFeedbackLink` and
`setWidgetLink` checked project *access* only and leaned entirely on the route guard, and the
run-result attachment methods (list, upload, delete) looked the row up by id and stopped —
no project check at all, so any authenticated internal user in any organisation could reach
them. All now check the project.


| Role | Scoping rule |
|---|---|
| **Super administrator** | None. The only principal that crosses organisation boundaries. |
| **Organisation administrator** | Every row where `organization_id = actor.organizationId`. |
| **Test lead** | Organisation, narrowed to **projects they are a member of**. What they may do in each is their *project* role: lead on the projects they lead, member on the rest. Nothing at the platform level lets them manage a project they do not lead. |
| **QA engineer** | Organisation, narrowed to projects they are a member of, plus any project containing a test case assigned to them (legacy behaviour in `ProjectService`, preserved). |
| **Tester** | Organisation, narrowed to projects they are on or assigned a case in; within one, they touch only **results for cases assigned to them** — the existing check in `TestRunResultService`, preserved. |
| **Support lead** | Every query filtered to `client_company_id = actor.clientCompanyId`. `supportqueue.assign` and `company.autoassign` additionally require `users.is_support_lead = true`. They manage their own company's roster through that same flag rather than a permission, and cannot touch the **primary** lead — that is the project's team lead's call. |
| **A supporter who is not a lead** (custom role) | Same `client_company_id` filter. Queue items are further narrowed to unassigned items plus those assigned to the actor. |

### Public principals

The three unauthenticated principals from the audit are **not** given roles. They keep their
token-based access, which is a separate authentication mechanism, and their routes declare
`publicRoute(...)` so they satisfy deny-by-default explicitly:

- Public ticket submitter — `projects.feedback_token`, plus email + one-time code for history.
- Live-chat visitor — `projects.live_chat_token`, then a server-issued `visitorId`.
- Partner integration — see gap G1 below.

---

## 6. Lockout and escalation guards

| Guard | Rule |
|---|---|
| **Locked role** | The Super administrator role cannot be edited, renamed, deleted, or stripped of `*`. Enforced in the service, not just hidden in the UI. |
| **Last `role.manage` role** | `role.manage` cannot be removed from the last role in an organisation that holds it. |
| **Last `role.manage` holder** | The last user in an organisation holding a role with `role.manage` cannot have that role removed, be deleted, or be deactivated. |
| **Last super administrator** | The last user holding the Super administrator role cannot have it removed or be deleted. |
| **Self-demotion** | A user may not remove their own last `role.manage`-bearing role. |
| **No privilege escalation** | A holder of `role.manage` who is **not** a super administrator may not grant a permission they do not themselves hold, nor assign a role containing one. Super administrators bypass this (they hold `*`). Two bounded exceptions: (1) a holder of the **built-in** Organisation administrator role may also grant anything that role is designed to hold, which excludes every platform-only and support-desk permission — without it, unticking a permission on your own role removed it from your own reach, and only a super administrator could restore it; (2) **assigning** an unmodified built-in role (Support lead, say) grants its own catalog-designed permissions regardless of the admin's personal reach — the bundle is the catalog's design, not theirs — but a permission a built-in role carries beyond its catalog definition, or any permission on a custom role, is still checked against what the admin can reach. Neither exception touches *creating*, *cloning* or *editing* a role's permission content: an admin still cannot author a new bundle, built-in or custom, that reaches past what they hold. |
| **Only what you can reach is shown** | A non-super administrator sees only the permissions they can grant — the ones they hold themselves, plus (for the built-in Organisation administrator alone) the rest of the set that role is designed to hold, so unticking a permission on your own role cannot put it out of your own reach: in the editor's catalog (a category with none left is dropped), and in each role's permission list and count. A role can carry more — Support lead has the client company's `supportqueue.*` — and that remainder is kept when the role is edited, and left out of a copy. Nothing they cannot grant is ever offered. |
| **Built-in role deletion** | Built-in roles cannot be deleted at any time. |
| **Custom role deletion** | Only when the role has zero members. |

Because `role.manage` can grant any permission, it is treated as effectively
administrator-level throughout: it is held only by Super administrator and Organisation
administrator in the seeded set.

---

## 7. Data model

```
permissions
  code           varchar(64) PK        -- 'project.manageall'
  category       varchar(40)           -- 'projects'
  label          varchar(120)          -- 'Manage all projects'
  description    text
  warning        text NULL             -- 'Every change is audited'
  sort_order     int

permission_categories
  key            varchar(40) PK        -- 'execution'
  label          varchar(80)           -- 'Test execution'
  description    text                  -- one line, shown under the card heading
  sort_order     int

roles
  id             uuid PK
  organization_id uuid NULL            -- NULL = platform-level (super admin role)
  key            varchar(60)           -- stable seed key, e.g. 'qa_engineer'
  name           varchar(80)
  description    text
  is_builtin     boolean
  is_locked      boolean
  created_at / updated_at
  UNIQUE (organization_id, key)
  UNIQUE (organization_id, lower(name))

role_permissions
  role_id        uuid FK -> roles(id) ON DELETE CASCADE
  permission_code varchar(64) FK -> permissions(code)
  PK (role_id, permission_code)

user_roles
  user_id        uuid FK -> users(id) ON DELETE CASCADE
  role_id        uuid FK -> roles(id) ON DELETE CASCADE
  granted_by     uuid NULL FK -> users(id)
  granted_at     timestamptz
  PK (user_id, role_id)
```

Roles are **per organisation** so that one customer's custom roles are invisible to another.
Built-in roles are seeded once per organisation (on registration and by backfill). The Super
administrator role is the single exception: `organization_id IS NULL`, platform-wide, and
visible only to a super administrator.

### Seeding

Idempotent, and safe to re-run:

- **Permissions and categories** are upserted by primary key. Labels, descriptions, warnings
  and sort order are refreshed on every run; the catalog is code-owned.
- **Built-in roles** are created if absent (matched on `organization_id` + `key`) with their
  designed permission set. If a role already exists, **its permission set is left alone** —
  an admin's customisation of a built-in role survives every re-seed and every deploy.
- `--reset-builtin-permissions` is an explicit opt-in flag that restores built-in roles to
  their designed sets. Nothing else resets them.
- New permissions added to the catalog later are **not** silently added to existing roles.
  They appear unchecked in the role editor, which is the deny-by-default behaviour.

#### Retired built-in roles

A built-in role dropped from the catalog is **converted, never deleted**. For every
organisation that has a copy, the role loses its seed key and its built-in flag and becomes
an ordinary custom role: its members and permissions are untouched, so nobody loses access,
and an admin can rename it, edit it, or delete it once it has no members. (Deleting it would
strip its members' access, and a built-in role cannot be deleted through the API.)

This is what `RETIRED_ROLE_KEYS` in the catalog lists — currently `qa_manager`,
`support_manager`, `support_agent` and `viewer`. It runs in migrations
`1783300000000-RetireQaAndSupportManagerRoles`, `1783310000000-RetireSupportAgentRole` and
`1783330000000-RetireViewerRole` (the later ones exist so a database that already ran the
earlier ones is still converted) and again in every seed, and is idempotent: once converted, a role no longer matches. Rolling either
migration back does nothing, on purpose: re-flagging a role an admin may since have edited as
built-in would let the seed overwrite it.

### Deployment order

**The migration must run before the new server code starts.** `permissionsMiddleware` resolves
permissions from `user_roles` on every authenticated request; if those tables do not exist
yet it answers 503 rather than failing open, so booting the new code against an unmigrated
database locks everyone out until `migration:run` completes. Standard migrate-then-deploy
ordering, but worth stating because the failure mode is total rather than partial.

After deploying, `npm run seed:access` is safe to run at any time and repairs an organisation
whose roles were never provisioned.

**`1783320000000-MovePermissionsToProjectLevel` must also run before the new code.** It adds
`project.manageall` and grants it to every role that held `project.configure` or
`project.create`, then removes the permissions the catalog no longer lists. That order matters:
the seed never adds a new permission to an existing role, so without the grant every existing
Organisation administrator would silently lose the ability to create projects or manage ones
they are not on. The migration checks its own grant landed and aborts *before* pruning if not,
because pruning deletes the only record of who held the old permissions. To check by hand
afterwards, every built-in `org_admin` role should hold `project.manageall`.

**`1783340000000-MoveClientCompaniesToProjectLevel`** removes `company.read`,
`company.manage` and `supporter.manage` from the permissions table; the foreign key clears
them from every role. Unlike the one above there is nothing to grant first: the Organisation
administrator manages every company through `project.manageall`, and a company's own support
lead through their lead flag. Run it after `1783320000000`.

### Migration of existing users

`users.role` is retained (not dropped) for one release. A data migration grants:

| Existing | Granted role |
|---|---|
| `role = 'superadmin'` | Super administrator |
| `role = 'admin'` | Organisation administrator |
| `role = 'user'`, leads no project | QA engineer |
| `role = 'user'`, leads at least one project (`project_members.role = team_lead`) | Test lead |
| `role = 'it_support'`, `is_support_lead = true` | Support lead |
| `role = 'it_support'`, `is_support_lead = false` | *(none — see below)* |

A supporter who is not a lead was granted Support agent when this migration first ran. That role
has since been retired, so a non-lead supporter whose account is created or backfilled *now* gets
no role; those who already held it keep it, as a custom role.

No existing user loses access: each new role is a superset of what its old role could reach
at the route level, and every service-level scoping check is preserved unchanged.

`project_members.role`, `users.is_support_lead` and `users.is_primary_support_lead` are
**kept as-is**. They are record-scoping facts, not app-wide grants, and section 5 layers
them under the permission checks.

---

## 8. Enforcement design

### Server

```js
// shared/access/can.js
can(actor, 'project.manageall')       // boolean; true if any of the actor's roles grants it, or '*'
requirePermission('role.manage')      // Express middleware -> 403 on failure
requireAny('role.manage','role.assign') // Express middleware, union
requireProjectAccess(reason)          // project.read at the route; the SERVICE decides by role in the project
requireAuthenticatedOnly(reason)      // signed in, no permission needed (own profile etc.)
publicRoute(reason)                   // explicit opt-out, satisfies deny-by-default
assertPermission(actor, code)         // service-layer guard, throws AppError(403)
hasWildcard(actor)                    // super administrator only, for the escalation guard
```

- `authMiddleware` continues to decode the JWT. A new `permissionsMiddleware` resolves the
  caller's effective permissions **from the database** and attaches them to `req.user`, with a
  short-lived per-process cache keyed by user id, invalidated on any role or assignment write.
  This is why permissions are *not* baked into the access token: a role edit must take effect
  immediately, which is what the "N members" impact warning in the UI promises.
- `shared/access/routeAudit.js` walks the mounted router tree at boot. A route that declares
  nothing has a denying handler **spliced into the front of its stack**, so it fails closed at
  request time as well as being named loudly in the log. `routeCoverage.spec.js` asserts the
  list is empty, so it also fails the build. This is the fix for gap G8.
- 85 routes are declared `requireProjectAccess(reason)`: the whole project-level surface
  (suites, cases, runs, results, bugs, feature requests, tickets, live chat, client
  companies, and editing or deleting a project). The route checks `project.read` only; the service then decides by the
  caller's role in *that* project (section 5). A route declared this way is a promise the
  service must keep, so each write path in those services calls `assertCanContribute` or
  `assertCanManageProject`, and the service specs pin it.
- The supporter-roster routes (`/client-companies/:id/supporters…`) and
  `/client-companies/me` are declared `requireAuthenticatedOnly` instead, because their
  second audience — a company's own IT support lead — holds no `project.read`. The service
  decides for both: an external supporter must be that company's lead, and anyone else must
  be the project's team lead or hold `project.manageall`.
- Three catalog permissions are read inside services rather than on a route:
  `project.readall` and `project.manageall` (they turn a project role into "everything in the
  organisation") and the two analytics permissions (they decide what the dashboard computes).
  `roleMatrix.spec.js` keeps that list honest: a catalog permission that is neither on a
  route nor named there fails the build.

### Audit

Every role change, permission change and role assignment writes to the existing
`activity_logs` table with `action` in:

`role.created`, `role.updated`, `role.deleted`, `role.permissions_changed`,
`role.assigned`, `role.unassigned`

and `metadata` carrying `{ before, after }`. Sensitive domain actions — amending a result on a
closed run above all (`result.amended`) — write the same before/after shape. Reading the log
requires `audit.read`.

### Client

`can(code)` comes from `AuthContext`, populated by `GET /api/v1/auth/me` (and by the login
response, so a fresh sign-in routes correctly without waiting for `/me`). `nav.ts` items carry
`permission?: string`; `ProtectedRoute` takes `anyOf?: string[]`. `lib/can.ts` mirrors the
server helper, wildcard included.

Role preview changed with it: previewing a lower role borrows **that role's real permission
set** from the roles list, because swapping only the role name would show a lower role's
navigation while leaving every admin control visible.

One deliberate divergence from the permission a route checks: the Team page's navigation item
and route are gated on `user.create`, not `user.read`. Engineers hold `user.read` so the
assignee picker works, but the page exists to manage people — this is the UI being *stricter*
than the API, which is the safe direction and matches what the app did before.

All of this is **for usability only** — the footer notice on the Roles & access page says so.

### API surface

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/access/permissions` | `role.read` |
| GET | `/api/v1/access/roles` | `role.read` |
| GET | `/api/v1/access/roles/:id` | `role.read` |
| POST | `/api/v1/access/roles` | `role.manage` |
| PATCH | `/api/v1/access/roles/:id` | `role.manage` |
| DELETE | `/api/v1/access/roles/:id` | `role.manage` |
| PUT | `/api/v1/users/:id/roles` | `role.assign` |

`GET /api/v1/roles` returns each role's `permissionCount` and `memberCount`, so the UI can
show impact before an edit.

---

## 9. Gaps from the audit, and how this model answers them

| Gap | Resolution |
|---|---|
| G1 unauthenticated `integrations/companies` | **Not fixed.** A permission model cannot secure a route with no principal, and the route is left as-is by decision. It is declared `publicRoute(...)` so it is visible rather than forgotten, and there is deliberately no `integration.manage` permission — a permission nothing checks would be a lie in the role editor. |
| G2 long-lived public tokens | Unchanged. Rotating a project's form or widget link is the project's team lead's call, checked in `setFeedbackLink` / `setWidgetLink` — which previously checked access only. |
| G3 site banner read is superadmin-only | Fixed: reading the current banner needs no permission (any authenticated user); `banner.publish` gates broadcasting. |
| G4 widget settings open to `user` | Fixed: changing them, and rotating the widget link, needs the project's team lead. |
| G5 import confirm open to any internal role | Fixed: upload and confirm both call `assertCanManageProject` in the service. |
| G6 bulk assignee change | Fixed: single and bulk assignment both need the project's team lead. |
| G7 undeclared notification routes | Fixed: declared explicitly; still self-scoped. |
| G8 no deny-by-default | Fixed: boot-time assertion plus fail-closed default. |
| G9/G10/G11 UI-only and drifting checks | Fixed: one catalog, one `can()`, shared shape on both sides. |
| G12/G13 ~70 hard-coded role checks | Migrated to `can(actor, code)`. Checks are replaced, not layered. |
| G14 implicit privilege granting | Fixed: `role.assign` + the no-escalation guard. |
| G15 no lockout protection | Fixed: section 6. |
| G16 `it_support` excluded by omission | Fixed: external roles hold no `project.read`, which every project-level route requires, so the internal surface is unreachable by construction. `roleMatrix.spec.js` asserts it for every project-level route. |

---

## 10. Decisions taken, and what is still open

### Still open

1. **G1 — `POST /api/v1/integrations/companies` is unauthenticated.** *Decided: left as-is
   for now.* A permission model cannot secure a route with no principal, and closing it is a
   breaking change for any partner already calling it. The route is declared
   `publicRoute("...UNAUTHENTICATED, see audit gap G1")` so it is visible rather than
   forgotten, and no `integration.manage` permission exists, because a permission nothing
   checks would be a lie in the role editor. The options when it is picked up: a per-project
   API key stored hashed and sent as `X-ServiceDesk4u-Key` (recommended), an HMAC signature over
   the body, or an allowlist of partner IPs. **Whichever is chosen, existing partners must be
   issued credentials before it ships.**

2. **Test lead, QA engineer and Tester are nearly the same role now.** With the project-level
   permissions gone they differ only in project export and analytics / SLA reporting. They were
   left seeded because retiring a built-in role is a data decision (members, and existing
   organisations' copies). If they are retired, `RETIRED_ROLE_KEYS` and a migration do it the
   way QA manager, Support manager and Support agent were.
3. **A team lead can now delete their own project.** `project.delete` was administrator-only. The
   review moved it to the project level, so `deleteProject` needs the team lead. That widens who
   can destroy a project and its contents; if it should stay narrower, it needs its own check
   (for example project owner or `project.manageall` only).
4. **The UI does not yet hide write controls from a read-only user.** The server refuses them
   with a clear message ("You have read-only access to this project"), so nothing is exposed,
   but the buttons are still shown. Likewise the Projects list only shows edit / delete to
   `project.manageall` holders, although the server also lets a project's own lead do both from
   the project page. Both need the client to know the viewer's role per project.

### Decided

5. **The Viewer role was retired.** Not needed. Existing copies became ordinary custom roles
   with their members and permissions untouched (see *Retired built-in roles*), so nobody loses
   access. The read-only *tier* it relied on stays: a custom role holding `project.readall`
   sees every project and, being on none, is resolved to `viewer` and turned away from every
   write path. So a read-only stakeholder is a custom role, not a built-in one.
6. **Working inside a project is decided at the project level.** *Decided by the review.* Roles,
   people, `project.read` / `readall` / `export` and reporting stay platform-level; suites, cases,
   runs, results, bugs, feature requests, tickets, live chat and project management follow the
   person's role in the project (`member` / `team_lead`). Two things could not be literal:
   creating a project (no project exists yet) and managing one you are not on (an abandoned
   project would be unmanageable), so both became one platform permission,
   `project.manageall`, held only by the Organisation administrator. A read-only `viewer` tier
   was added so anyone with org-wide read but no project role cannot write.
7. **Role granularity — 6 seeded.** The migration is lossless: a legacy `user` who leads
   a project becomes a Test lead and everyone else a QA engineer, so nobody loses a capability
   they have today. Promoting people into Tester is a manual follow-up an admin can do from the
   Team screen whenever they like. QA manager, Support manager, Support agent and Viewer were
   seeded at first and dropped as unnecessary; see *Retired built-in roles*.
8. **Client companies and their supporters are project-level too.** *Decided by the review
   follow-up.* A company belongs to a project, so `company.read`, `company.manage` and
   `supporter.manage` left the catalog: the project's team lead (or `project.manageall`)
   creates, edits, deletes and rosters its companies. Two things stay as they were: a
   company's own support lead still manages their own roster (the flag, not a permission), and
   the primary lead is still protected from peers. What widened is who on the product side may
   do it: any team lead of the project, not only an administrator. `/client-companies/me`
   is now open to any signed-in supporter, for their own company only; before, it needed
   `company.read`, which only a Support lead held.
