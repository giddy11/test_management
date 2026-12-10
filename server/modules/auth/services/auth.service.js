// modules/auth/services/auth.service.js
// All authentication business logic. Throws AppError for domain failures.
const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const { AuthRepository } = require("../repositories/auth.repository");
const {
  AccessRepository,
} = require("../../access/repositories/access.repository");
const { AppError } = require("../../../shared/errors/AppError");
const {
  provisionOrganizationAccess,
} = require("../../access/services/provisionOrganization");
const { SubscriptionService } = require("../../subscription/services/subscription.service");
const { env } = require("../../../config/env");
const { AuthProvider, UserRole, OtpType } = require("../../../config/constants");
const {
  hashPassword,
  comparePassword,
  hashToken,
  generateOtp,
} = require("../../../shared/utils/password");
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  accessTokenTtlSeconds,
} = require("../../../shared/utils/jwt");
const {
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require("../../../shared/utils/mailer");
const { mergePreferences } = require("../../notification/domain/notificationPreferences");

class AuthService {
  static Instance = new AuthService();

  constructor(authRepo = AuthRepository.Instance, accessRepo = AccessRepository.Instance) {
    this.authRepo = authRepo;
    this.accessRepo = accessRepo;
    this.googleClient = env.google.clientId
      ? new OAuth2Client(env.google.clientId)
      : null;
  }

  // ── Token helpers ────────────────────────────────────────────────────────────
  async issueTokens(user) {
    const payload = {
      id: user.id,
      email: user.email,
      // Carried so the audit trail can denormalise who did a thing onto the log
      // row without a lookup per write. A token issued before this existed just
      // falls back to the email — see ActivityService.buildEntry.
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      role: user.role,
      organizationId: user.organizationId ?? null,
      clientCompanyId: user.clientCompanyId ?? null,
      isSupportLead: user.isSupportLead ?? false,
    };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken({ id: user.id });

    const decoded = verifyRefreshToken(refreshToken);
    await this.authRepo.saveRefreshToken({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(decoded.exp * 1000),
      revoked: false,
    });

    return { accessToken, refreshToken, expiresIn: accessTokenTtlSeconds() };
  }

  // Attaches the caller's roles and effective permissions to a user about to
  // be returned in an auth response. The client builds its can() from these,
  // and routes its post-login redirect on them — without this a fresh login
  // would look permissionless until /me resolved. Every method that returns the
  // caller's own user goes through this too: the client writes those responses
  // straight into its current-user cache, so a user without permissions there
  // hides every permission-gated screen until the next /me.
  async withAccess(user) {
    const [roles, permissions] = await Promise.all([
      this.accessRepo.rolesForUser(user.id),
      this.accessRepo.effectivePermissions(user.id),
    ]);
    user.roles = roles;
    user.permissions = permissions;
    return user;
  }

  // Generates a fresh OTP, invalidates older ones of the same type, emails it.
  // Public flows leave awaitDelivery false (fire-and-forget); admin-triggered
  // resends pass awaitDelivery: true so delivery errors surface immediately and
  // the new email_logs entry is written before the response returns.
  async issueOtp(user, type, { awaitDelivery = false } = {}) {
    const code = generateOtp(6);
    await this.authRepo.invalidateOtps(user.email, type);
    await this.authRepo.saveOtp({
      email: user.email,
      codeHash: hashToken(code),
      type,
      expiresAt: new Date(Date.now() + env.otpTtlMinutes * 60 * 1000),
    });

    const sender =
      type === OtpType.VERIFY_EMAIL ? sendVerificationEmail : sendPasswordResetEmail;
    if (!env.isProduction) console.info(`[otp] ${type} for ${user.email}: ${code}`);
    if (awaitDelivery) {
      await sender(user.email, code, user.firstName, user.organizationId);
      return;
    }
    // Fire-and-forget — an email failure must never break the request.
    sender(user.email, code, user.firstName, user.organizationId).catch((err) =>
      console.error("[mailer] send failed:", err.message)
    );
  }

  // ── Register ─────────────────────────────────────────────────────────────────
  async register(data) {
    const existing = await this.authRepo.findUserByEmail(data.email);
    if (existing) {
      throw new AppError("An account with this email already exists", 409);
    }

    const user = await this.authRepo.createUser({
      firstName: data.firstName,
      lastName: data.lastName,
      companyName: data.companyName,
      email: data.email,
      password: await hashPassword(data.password),
      phoneNumber: data.phoneNumber ?? null,
      address: data.address ?? null,
      city: data.city ?? null,
      state: data.state ?? null,
      country: data.country ?? null,
      role: UserRole.ADMIN,
      provider: AuthProvider.LOCAL,
      isEmailVerified: false,
      organizationId: crypto.randomUUID(), // this admin starts a new organisation
    });

    // A brand-new organisation needs its own copy of the built-in roles before
    // anyone can be given one. The registering admin becomes its Organisation
    // administrator — without this they would hold no permissions at all.
    await provisionOrganizationAccess(user);

    // Their trial (or Free) starts now; without a subscription the app is
    // locked. A failure here must not lose the registration: the platform
    // owner can still set the plan by hand. Logged loudly.
    try {
      await SubscriptionService.Instance.startForNewOrganization(user.organizationId, data.plan ?? null);
    } catch (err) {
      console.error(`[plans] Couldn't start the subscription for organisation ${user.organizationId}:`, err.message);
    }

    await this.issueOtp(user, OtpType.VERIFY_EMAIL);
    const tokens = await this.issueTokens(user);
    return { user: await this.withAccess(user), tokens };
  }

  // ── Email verification ─────────────────────────────────────────────────────────
  async verifyEmail({ email, code }) {
    const user = await this.authRepo.findUserByEmail(email);
    if (!user) throw new AppError("Account not found", 404);
    if (user.isEmailVerified) return this.withAccess(user);

    const otp = await this.authRepo.findActiveOtp(
      email,
      OtpType.VERIFY_EMAIL,
      hashToken(code)
    );
    if (!otp) throw new AppError("Invalid or expired code", 400);

    await this.authRepo.consumeOtp(otp.id);
    return this.withAccess(await this.authRepo.updateUser(user.id, { isEmailVerified: true }));
  }

  async resendVerification({ email }) {
    const user = await this.authRepo.findUserByEmail(email);
    // Only issue if the account exists and is still unverified.
    if (user && !user.isEmailVerified) {
      await this.issueOtp(user, OtpType.VERIFY_EMAIL);
    }
  }

  // ── Login ────────────────────────────────────────────────────────────────────
  async login({ email, password }) {
    const user = await this.authRepo.findUserByEmailWithPassword(email);
    if (!user || !user.password) {
      throw new AppError("Invalid email or password", 401);
    }
    const valid = await comparePassword(password, user.password);
    if (!valid) throw new AppError("Invalid email or password", 401);

    const tokens = await this.issueTokens(user);
    return { user: await this.withAccess(user), tokens };
  }

  // ── Chrome extension session ────────────────────────────────────────────────
  // The web app's /connect-extension page asks for this on behalf of a signed-in
  // user (any sign-in method, Google included) and hands it to the Chrome
  // extension. A separate refresh token, so the extension and the web app
  // rotate their own sessions without signing each other out.
  async extensionSession(userId) {
    const user = await this.authRepo.findUserById(userId);
    if (!user) throw new AppError("Account not found", 404);
    const tokens = await this.issueTokens(user);
    return { user: await this.withAccess(user), tokens };
  }

  // ── Refresh ──────────────────────────────────────────────────────────────────
  async refresh({ refreshToken }) {
    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      throw new AppError("Refresh token invalid or expired", 401);
    }

    const record = await this.authRepo.findActiveRefreshToken(
      decoded.id,
      hashToken(refreshToken)
    );
    if (!record) throw new AppError("Refresh token invalid or expired", 401);

    const user = await this.authRepo.findUserById(decoded.id);
    if (!user) throw new AppError("Refresh token invalid or expired", 401);

    await this.authRepo.revokeRefreshToken(record.id);
    const tokens = await this.issueTokens(user);
    return { user: await this.withAccess(user), tokens };
  }

  // ── Logout ───────────────────────────────────────────────────────────────────
  async logout({ refreshToken }) {
    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      return; // already invalid — idempotent
    }
    const record = await this.authRepo.findActiveRefreshToken(
      decoded.id,
      hashToken(refreshToken)
    );
    if (record) await this.authRepo.revokeRefreshToken(record.id);
  }

  // ── Forgot / reset password ─────────────────────────────────────────────────────
  async forgotPassword({ email }) {
    const user = await this.authRepo.findUserByEmail(email);
    // Never reveal whether the email exists — always resolve the same way.
    if (user && user.provider === AuthProvider.LOCAL) {
      await this.issueOtp(user, OtpType.RESET_PASSWORD);
    }
  }

  async resetPassword({ email, code, newPassword }) {
    const user = await this.authRepo.findUserByEmail(email);
    if (!user) throw new AppError("Invalid or expired code", 400);

    const otp = await this.authRepo.findActiveOtp(
      email,
      OtpType.RESET_PASSWORD,
      hashToken(code)
    );
    if (!otp) throw new AppError("Invalid or expired code", 400);

    await this.authRepo.consumeOtp(otp.id);
    await this.authRepo.updateUser(user.id, {
      password: await hashPassword(newPassword),
    });
    // Force re-login everywhere after a password change.
    await this.authRepo.revokeAllForUser(user.id);
  }

  // ── Change password (authenticated user) ────────────────────────────────────────
  async changePassword(actorId, { currentPassword, newPassword }) {
    const user = await this.authRepo.findUserById(actorId);
    if (!user) throw new AppError("Account not found", 404);
    if (!user.password) {
      throw new AppError("Password change is not available for accounts using Google Sign In", 400);
    }
    const userWithPw = await this.authRepo.findUserByEmailWithPassword(user.email);
    const valid = await comparePassword(currentPassword, userWithPw.password);
    if (!valid) throw new AppError("Current password is incorrect", 400);
    await this.authRepo.updateUser(actorId, { password: await hashPassword(newPassword) });
    // Revoke all refresh tokens to force re-login everywhere.
    await this.authRepo.revokeAllForUser(actorId);
  }

  // ── Update own profile (authenticated user) ──────────────────────────────────────
  async updateProfile(actorId, data) {
    const user = await this.authRepo.findUserById(actorId);
    if (!user) throw new AppError("Account not found", 404);

    if (data.email && data.email !== user.email) {
      const existing = await this.authRepo.findUserByEmail(data.email);
      if (existing) throw new AppError("This email is already in use", 409);
    }

    const patch = {};
    if (data.firstName !== undefined) patch.firstName = data.firstName;
    if (data.lastName !== undefined) patch.lastName = data.lastName;
    if (data.email !== undefined) patch.email = data.email;
    if (data.companyName !== undefined) patch.companyName = data.companyName;
    if (data.phoneNumber !== undefined) patch.phoneNumber = data.phoneNumber;
    if (data.address !== undefined) patch.address = data.address;
    if (data.city !== undefined) patch.city = data.city;
    if (data.state !== undefined) patch.state = data.state;
    if (data.country !== undefined) patch.country = data.country;

    return this.withAccess(await this.authRepo.updateUser(actorId, patch));
  }

  // ── Onboarding tour status ────────────────────────────────────────────────────
  async setOnboardingStatus(actorId, completed) {
    const user = await this.authRepo.findUserById(actorId);
    if (!user) throw new AppError("Account not found", 404);
    return this.withAccess(await this.authRepo.updateUser(actorId, { onboardingCompleted: completed }));
  }

  // ── Notification sound preference ─────────────────────────────────────────────
  async setNotificationSoundEnabled(actorId, enabled) {
    const user = await this.authRepo.findUserById(actorId);
    if (!user) throw new AppError("Account not found", 404);
    return this.withAccess(await this.authRepo.updateUser(actorId, { notificationSoundEnabled: enabled }));
  }

  // ── Notification preferences (in-app / email per app area) ───────────────────
  // patch: { [category]: { inApp?, email? } } — merged over what's stored.
  async updateNotificationPreferences(actorId, patch) {
    const user = await this.authRepo.findUserById(actorId);
    if (!user) throw new AppError("Account not found", 404);
    return this.withAccess(
      await this.authRepo.updateUser(actorId, {
        notificationPreferences: mergePreferences(user.notificationPreferences, patch),
      })
    );
  }

  // ── Google Sign In ─────────────────────────────────────────────────────────────
  async google({ idToken }) {
    if (!this.googleClient) {
      throw new AppError("Google Sign In is not configured", 503);
    }

    let payload;
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: env.google.clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new AppError("Invalid Google token", 401);
    }

    if (!payload?.email || !payload.email_verified) {
      throw new AppError("Google account email is not verified", 401);
    }

    // Google is login-only: the account must already exist (signup needs company
    // details Google can't provide).
    let user = await this.authRepo.findUserByGoogleId(payload.sub);
    if (!user) user = await this.authRepo.findUserByEmail(payload.email);

    if (!user) {
      throw new AppError(
        "No ServiceDesk4u account is linked to this Google account. Please sign up first.",
        404
      );
    }

    if (!user.googleId) {
      // First Google login for an existing email account — link the identity.
      user = await this.authRepo.updateUser(user.id, {
        googleId: payload.sub,
        avatarUrl: user.avatarUrl ?? payload.picture ?? null,
        isEmailVerified: true,
      });
    }

    const tokens = await this.issueTokens(user);
    return { user: await this.withAccess(user), tokens };
  }
}

module.exports = { AuthService };
