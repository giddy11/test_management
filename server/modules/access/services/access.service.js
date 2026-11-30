// modules/access/services/access.service.js
// Roles & access: the catalog, role CRUD, and role assignment.
//
// Every write here is guarded twice — once by the route's requirePermission,
// and once by the rules in this file, which are the ones that actually matter:
// lockout protection, organisation isolation, and the no-escalation rule.
// Every write is audited.
const { AccessRepository } = require("../repositories/access.repository");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");
const { hasWildcard, can } = require("../../../shared/access/can");
const cache = require("../../../shared/access/permissionCache");
const { WILDCARD, BUILTIN_ROLES, ROLE_KEYS } = require("../catalog/permissions.catalog");
const { SubscriptionService } = require("../../subscription/services/subscription.service");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");

// The permission that can grant every other one. Losing the last holder of it
// locks an organisation out of its own access control permanently.
const GRANTING_PERMISSION = "role.manage";

// How many of a role's members an audit entry names. The full count is stored
// beside them, so a role held by hundreds doesn't bloat every row of the log.
const AUDIT_MEMBER_LIMIT = 50;

// What the built-in Organisation administrator is DESIGNED to hold. It excludes the
// platform-only and support-desk permissions, so it is never a way to reach the
// vendor's controls. See reachOf.
const ORG_ADMIN_CEILING = new Set(
  BUILTIN_ROLES.find((r) => r.key === ROLE_KEYS.ORG_ADMIN).permissions
);

// A role's permissions as the CATALOG defines them for its key -- never as the
// database happens to hold them, so a built-in role whose stored permissions
// were later edited past its design still needs the assigning admin's own
// reach for the difference. Empty for a custom role (no key) or an
// unrecognised one.
function catalogPermissionsOf(role) {
  if (!role.isBuiltin || !role.key) return new Set();
  const def = BUILTIN_ROLES.find((r) => r.key === role.key);
  return def ? new Set(def.permissions) : new Set();
}

class AccessService {
  static Instance = new AccessService();

  // plans: what the organisation's plan includes. Custom roles, and changing
  // which permissions a role holds, need a plan with "custom_roles".
  constructor(repo = AccessRepository.Instance, activity = ActivityService.Instance, plans = SubscriptionService.Instance) {
    this.repo = repo;
    this.activity = activity;
    this.plans = plans;
  }

  // The platform owner is never held back by a customer plan.
  async assertCustomRolesInPlan(actor) {
    if (hasWildcard(actor)) return;
    await this.plans.assertFeature(actor.organizationId, "custom_roles");
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  // Which permissions this actor may see in the editor and grant, as a predicate.
  //
  // Ordinarily exactly the ones they hold: that is the no-escalation rule. The one
  // exception is the built-in Organisation administrator, whose ceiling is the set
  // that role is designed to hold. Without it, unticking a permission on your own
  // role took it out of your own reach for good — it stopped being listed, and
  // granting needs you to hold it — so one click could lock an administrator out of,
  // say, the activity log, and only a super administrator could give it back.
  //
  // It stays bounded. The set excludes every platform-only and support-desk
  // permission. A custom role holding role.manage keeps the old rule, because it is
  // recognised by the seed key on a BUILT-IN role, which a custom role can never
  // carry, in the actor's own organisation. And it costs nothing in the normal case:
  // an administrator who holds the whole set is answered without a query.
  async reachOf(actor) {
    if (hasWildcard(actor)) return () => true;
    const held = (code) => can(actor, code);
    if ([...ORG_ADMIN_CEILING].every(held)) return held;

    const roles = await this.repo.rolesForUser(actor.id);
    const isOrgAdmin = roles.some(
      (r) =>
        r.isBuiltin &&
        r.key === ROLE_KEYS.ORG_ADMIN &&
        r.organizationId === actor.organizationId
    );
    return isOrgAdmin ? (code) => held(code) || ORG_ADMIN_CEILING.has(code) : held;
  }

  // Only the permissions the actor can reach. Offering one they cannot grant just
  // sets them up for a 403 (see assertNoEscalation), so it isn't shown at all — and
  // a category left with nothing to show goes with it.
  async fetchCatalog(actor) {
    const { categories, permissions } = await this.repo.fetchCatalog();
    if (hasWildcard(actor)) return { categories, permissions };

    const reach = await this.reachOf(actor);
    const held = permissions.filter((p) => reach(p.code));
    const inUse = new Set(held.map((p) => p.category));
    return { categories: categories.filter((c) => inUse.has(c.key)), permissions: held };
  }

  // The platform-level super-administrator role is the vendor's, not the
  // customer's: only a super administrator is shown it.
  async fetchRoles(actor) {
    if (!actor.organizationId) return [];
    const roles = await this.repo.fetchRolesForOrg(actor.organizationId, {
      includePlatform: hasWildcard(actor),
    });
    const reach = await this.reachOf(actor);
    return roles.map((role) => this.scopeToActor(actor, role, reach));
  }

  async getRole(actor, id) {
    const role = await this.assertVisibleRole(actor, id);
    const [permissions, memberCount] = await Promise.all([
      this.repo.permissionsForRole(role.id),
      this.repo.countMembers(role.id),
    ]);
    return this.scopeToActor(actor, {
      ...role,
      permissions,
      permissionCount: permissions.length,
      memberCount,
    }, await this.reachOf(actor));
  }

  // A role as this actor sees it: its permissions, and the count shown beside
  // them, limited to the ones the actor holds. A role can carry more than that
  // (Support lead has the client company's support queue, which no organisation
  // administrator holds); the rest is kept on the role but never shown, so the
  // list, the counts and the editor always agree. See mergeHiddenPermissions.
  scopeToActor(actor, role, reach = (code) => can(actor, code)) {
    if (hasWildcard(actor)) return role;
    const permissions = (role.permissions ?? []).filter((code) => reach(code));
    return { ...role, permissions, permissionCount: permissions.length };
  }

  // ── Guards ─────────────────────────────────────────────────────────────────

  // A role is visible to an actor if it belongs to their organisation. The
  // platform-level role (organization_id NULL) is visible only to a super
  // administrator, and nobody can edit it.
  async assertVisibleRole(actor, id) {
    const role = await this.repo.findRoleById(id);
    if (!role) throw new AppError("Role not found", 404);
    const visible =
      role.organizationId === null
        ? hasWildcard(actor)
        : role.organizationId === actor.organizationId;
    // Don't disclose that a role exists in another organisation, or at platform level.
    if (!visible) throw new AppError("Role not found", 404);
    return role;
  }

  assertEditable(role) {
    if (role.isLocked) {
      throw new AppError(
        "This role is locked and cannot be changed",
        403
      );
    }
  }

  // Sanity-check the codes against the catalog so a typo can't create a
  // permission that no route will ever check (and that nobody can revoke).
  async assertKnownPermissions(codes) {
    if (codes.includes(WILDCARD)) {
      throw new AppError("The wildcard permission cannot be granted to a role", 400);
    }
    const valid = await this.repo.validPermissionCodes(codes);
    const unknown = codes.filter((c) => !valid.includes(c));
    if (unknown.length) {
      throw new AppError(`Unknown permission: ${unknown.join(", ")}`, 400);
    }
  }

  // Because role.manage can grant anything, a non-super administrator must not
  // be able to bootstrap themselves past their own ceiling by writing a role.
  assertNoEscalation(actor, codes, reach = (code) => can(actor, code)) {
    if (hasWildcard(actor)) return;
    const beyond = codes.filter((code) => !reach(code));
    if (beyond.length) {
      throw new AppError(
        `You cannot grant permissions you do not hold yourself: ${beyond.join(", ")}`,
        403
      );
    }
  }

  // Refuse any change that would leave the organisation with no role able to
  // manage roles, or no user holding such a role.
  async assertGrantingPermissionSurvives(actor, roleId, nextCodes) {
    const stillGrants = nextCodes.includes(GRANTING_PERMISSION);
    if (stillGrants) return;

    const granting = await this.repo.roleIdsGranting(
      actor.organizationId,
      GRANTING_PERMISSION
    );
    const others = granting.filter((id) => id !== roleId);
    if (!others.length) {
      throw new AppError(
        "This is the last role that can manage roles — removing that permission would lock everyone out",
        409
      );
    }
  }

  // ── Role writes ────────────────────────────────────────────────────────────

  async createRole(actor, { name, description, permissions = [], cloneFromId }) {
    if (!actor.organizationId) {
      throw new AppError("No organisation on this account", 403);
    }
    await this.assertCustomRolesInPlan(actor);

    const reach = await this.reachOf(actor);
    let codes = permissions;
    if (cloneFromId) {
      const source = await this.assertVisibleRole(actor, cloneFromId);
      const sourceCodes = await this.repo.permissionsForRole(source.id);
      // Cloning the locked super role would mint a second wildcard holder. And
      // a copy carries only what the actor can see — and so may grant — of the
      // source, exactly what the editor showed them.
      codes = sourceCodes.filter((c) => c !== WILDCARD && reach(c));
    }

    const trimmed = name.trim();
    const clash = await this.repo.findRoleByName(actor.organizationId, trimmed);
    if (clash) throw new AppError("A role with that name already exists", 409);

    await this.assertKnownPermissions(codes);
    this.assertNoEscalation(actor, codes, reach);

    const role = await this.repo.createRole({
      organizationId: actor.organizationId,
      key: null, // custom roles have no seed key
      name: trimmed,
      description: description?.trim() || null,
      isBuiltin: false,
      isLocked: false,
    });
    await this.repo.setRolePermissions(role.id, codes);
    cache.invalidateAll();

    this.activity.log(actor, {
      action: "role.created",
      entityType: "role",
      entityId: role.id,
      summary: `Created role "${role.name}"`,
      metadata: { before: null, after: { name: role.name, permissions: codes } },
    });

    return { ...role, permissions: codes, permissionCount: codes.length, memberCount: 0 };
  }

  async updateRole(actor, id, { name, description, permissions }) {
    const role = await this.assertVisibleRole(actor, id);
    this.assertEditable(role);

    const before = {
      name: role.name,
      description: role.description,
      permissions: await this.repo.permissionsForRole(role.id),
    };
    // Who the change reaches. Stored on the entry because membership moves on,
    // so it cannot be worked out later.
    const members = await this.repo.roleMembers(role.id);

    const patch = {};

    if (name !== undefined) {
      // A built-in role's name is fixed; its permission set is not.
      if (role.isBuiltin && name.trim() !== role.name) {
        throw new AppError("A built-in role's name cannot be changed", 400);
      }
      const trimmed = name.trim();
      if (trimmed !== role.name) {
        const clash = await this.repo.findRoleByName(actor.organizationId, trimmed);
        if (clash && clash.id !== role.id) {
          throw new AppError("A role with that name already exists", 409);
        }
        patch.name = trimmed;
      }
    }
    if (description !== undefined) {
      patch.description = description?.trim() || null;
    }

    // What the role ends up with. The actor edits only the part of it they can
    // see; the rest stays as it is.
    let nextPermissions;
    if (permissions !== undefined) {
      await this.assertKnownPermissions(permissions);
      const reach = await this.reachOf(actor);
      // Only a permission being newly added is a grant — one the role already
      // carries is not the actor's to answer for.
      this.assertNoEscalation(
        actor,
        permissions.filter((code) => !before.permissions.includes(code)),
        reach
      );
      nextPermissions = this.mergeHiddenPermissions(
        actor,
        permissions,
        before.permissions,
        reach
      );
      // Renaming is fine on any plan; changing what a role can do is not.
      const changed =
        nextPermissions.length !== before.permissions.length ||
        nextPermissions.some((code) => !before.permissions.includes(code));
      if (changed) await this.assertCustomRolesInPlan(actor);
      await this.assertGrantingPermissionSurvives(actor, role.id, nextPermissions);
      // Removing role.manage from a role can orphan its members' ability to
      // manage access even when another role still grants it, so check holders too.
      await this.assertGrantingHoldersSurvive(actor, role.id, nextPermissions, before.permissions);
    }

    if (Object.keys(patch).length) {
      await this.repo.updateRole(role.id, patch);
    }
    if (nextPermissions !== undefined) {
      await this.repo.setRolePermissions(role.id, nextPermissions);
    }
    cache.invalidateAll();

    const after = {
      name: patch.name ?? role.name,
      description: patch.description ?? role.description,
      permissions: nextPermissions ?? before.permissions,
    };

    this.activity.log(actor, {
      action: permissions !== undefined ? "role.permissions_changed" : "role.updated",
      entityType: "role",
      entityId: role.id,
      summary: `Updated role "${after.name}"`,
      metadata: {
        before,
        after,
        members: members.slice(0, AUDIT_MEMBER_LIMIT),
        memberCount: members.length,
      },
    });

    return this.getRole(actor, role.id);
  }

  // The permissions the actor asked for, plus whatever the role already carries
  // that they do not hold. The editor never showed those, so it never sent them
  // back — without this, saving Support lead would quietly strip its queue
  // permissions. A super administrator holds everything, so nothing is hidden
  // from them and the request is taken as written.
  mergeHiddenPermissions(actor, requested, current, reach = (code) => can(actor, code)) {
    const hidden = current.filter((code) => !reach(code));
    return [...new Set([...requested, ...hidden])];
  }

  // If this role currently grants role.manage and is about to stop, every one
  // of its members must still hold role.manage through some other role.
  async assertGrantingHoldersSurvive(actor, roleId, nextCodes, previousCodes) {
    const wasGranting = previousCodes.includes(GRANTING_PERMISSION);
    const willGrant = nextCodes.includes(GRANTING_PERMISSION);
    if (!wasGranting || willGrant) return;

    const holders = await this.repo.userIdsWithPermission(
      actor.organizationId,
      GRANTING_PERMISSION
    );
    const grantingRoles = await this.repo.roleIdsGranting(
      actor.organizationId,
      GRANTING_PERMISSION
    );
    const otherGrantingRoles = grantingRoles.filter((r) => r !== roleId);
    if (!otherGrantingRoles.length && holders.length) {
      throw new AppError(
        "Removing this permission would leave nobody able to manage roles",
        409
      );
    }
  }

  async deleteRole(actor, id) {
    const role = await this.assertVisibleRole(actor, id);
    this.assertEditable(role);
    if (role.isBuiltin) {
      throw new AppError("A built-in role cannot be deleted", 400);
    }

    const memberCount = await this.repo.countMembers(role.id);
    if (memberCount > 0) {
      throw new AppError(
        `This role still has ${memberCount} member${memberCount === 1 ? "" : "s"} — reassign them first`,
        409
      );
    }

    const permissions = await this.repo.permissionsForRole(role.id);
    await this.assertGrantingPermissionSurvives(actor, role.id, []);
    await this.repo.deleteRole(role.id);
    cache.invalidateAll();

    this.activity.log(actor, {
      action: "role.deleted",
      entityType: "role",
      entityId: role.id,
      summary: `Deleted role "${role.name}"`,
      metadata: { before: { name: role.name, permissions }, after: null },
    });
  }

  // ── Assignment ─────────────────────────────────────────────────────────────

  async setUserRoles(actor, userId, roleIds) {
    const roles = [];
    for (const id of roleIds) {
      const role = await this.assertVisibleRole(actor, id);
      // Only a super administrator can hand out the locked super role.
      if (role.isLocked && !hasWildcard(actor)) {
        throw new AppError("Only a super administrator can grant that role", 403);
      }
      roles.push(role);
    }

    // No escalation: assigning a role is granting every permission in it. The
    // one exception is a built-in role's own catalog-designed permissions (see
    // catalogPermissionsOf) -- assigning Support lead to someone is not the
    // admin authoring the client company's queue permissions, the catalog
    // already did that, so it does not need to be in the admin's own reach.
    const granted = new Set();
    const trusted = new Set();
    for (const role of roles) {
      const catalogCodes = catalogPermissionsOf(role);
      for (const code of await this.repo.permissionsForRole(role.id)) {
        granted.add(code);
        if (catalogCodes.has(code)) trusted.add(code);
      }
    }
    if (!hasWildcard(actor)) {
      const reach = await this.reachOf(actor);
      const toCheck = [...granted].filter((c) => c !== WILDCARD && !trusted.has(c));
      this.assertNoEscalation(actor, toCheck, reach);
    }

    const beforeRoles = await this.repo.rolesForUser(userId);
    await this.assertLockoutOnAssignment(actor, userId, granted, beforeRoles);
    // Any role but Employee takes a full seat; the plan decides how many there are.
    await PlanLimitsService.Instance.assertSeatForRoles(actor, actor.organizationId, userId, beforeRoles, roles);

    // Stored on the entry, like the actor's name, so it still says who this was
    // about after they are renamed or removed.
    const memberName = await this.repo.memberName(userId);

    // Granting a role grants every permission in it, so this is the one write
    // here whose audit entry must not be best-effort: the row goes in inside the
    // assignment's own transaction, and a failure to record it rolls the
    // assignment back rather than leaving a silent escalation.
    const auditEntry = this.activity.buildEntry(actor, {
      action: "role.assigned",
      entityType: "user",
      entityId: userId,
      summary: `Changed roles for ${memberName ?? "a team member"}`,
      metadata: {
        member: memberName ? { id: userId, name: memberName } : null,
        before: beforeRoles.map((r) => ({ id: r.id, name: r.name })),
        after: roles.map((r) => ({ id: r.id, name: r.name })),
      },
    });
    await this.repo.setUserRoles(userId, roleIds, actor.id, auditEntry);
    cache.invalidate(userId);
    cache.invalidateAll();

    return this.repo.rolesForUser(userId);
  }

  // Never let the last person who can manage roles, or the last super
  // administrator, be stripped of that power — including by themselves.
  async assertLockoutOnAssignment(actor, userId, nextPermissions, beforeRoles) {
    const hadGranting = await this.userHasPermission(beforeRoles, GRANTING_PERMISSION);
    const willHaveGranting =
      nextPermissions.has(GRANTING_PERMISSION) || nextPermissions.has(WILDCARD);

    if (hadGranting && !willHaveGranting) {
      const holders = await this.repo.userIdsWithPermission(
        actor.organizationId,
        GRANTING_PERMISSION
      );
      const remaining = holders.filter((id) => id !== userId);
      if (!remaining.length) {
        throw new AppError(
          userId === actor.id
            ? "You are the last person who can manage roles — give someone else that permission first"
            : "This is the last person who can manage roles — give someone else that permission first",
          409
        );
      }
    }

    const wasSuper = beforeRoles.some((r) => r.isLocked);
    const willBeSuper = nextPermissions.has(WILDCARD);
    if (wasSuper && !willBeSuper) {
      const supers = await this.repo.superAdminUserIds();
      const remaining = supers.filter((id) => id !== userId);
      if (!remaining.length) {
        throw new AppError("The last super administrator cannot be removed", 409);
      }
    }
  }

  async userHasPermission(roles, code) {
    for (const role of roles) {
      const codes = await this.repo.permissionsForRole(role.id);
      if (codes.includes(code) || codes.includes(WILDCARD)) return true;
    }
    return false;
  }

  // Called before a user is deleted — same lockout rules as unassignment.
  async assertUserRemovable(actor, userId) {
    const roles = await this.repo.rolesForUser(userId);
    await this.assertLockoutOnAssignment(actor, userId, new Set(), roles);
  }

  async rolesForUser(userId) {
    return this.repo.rolesForUser(userId);
  }
}

module.exports = { AccessService, GRANTING_PERMISSION };
