// modules/auth/routes/auth.routes.js
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { publicRoute, requireAuthenticatedOnly } = require("../../../shared/access/can");
const { authRateLimiter } = require("../../../shared/middleware/rateLimiter.middleware");
const {
  registerSchema,
  loginSchema,
  refreshSchema,
  logoutSchema,
  googleSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  updateProfileSchema,
  updateOnboardingSchema,
  updateNotificationSoundSchema,
  updateNotificationPreferencesSchema,
} = require("../validators/auth.schema");
const { AuthController } = require("../controllers/auth.controller");

router.post("/register", publicRoute("Registration"), authRateLimiter, validate(registerSchema), AuthController.register);
router.post("/login", publicRoute("Sign-in"), authRateLimiter, validate(loginSchema), AuthController.login);
router.post("/refresh", publicRoute("Token refresh"), authRateLimiter, validate(refreshSchema), AuthController.refresh);
router.post("/google", publicRoute("Google sign-in"), authRateLimiter, validate(googleSchema), AuthController.google);

// Email verification
router.post("/verify-email", publicRoute("Email verification"), authRateLimiter, validate(verifyEmailSchema), AuthController.verifyEmail);
router.post("/resend-verification", publicRoute("Email verification"), authRateLimiter, validate(resendVerificationSchema), AuthController.resendVerification);

// Password reset
router.post("/forgot-password", publicRoute("Password reset"), authRateLimiter, validate(forgotPasswordSchema), AuthController.forgotPassword);
router.post("/reset-password", publicRoute("Password reset"), authRateLimiter, validate(resetPasswordSchema), AuthController.resetPassword);

// No access token needed: holding the refresh token is the proof, and ending it
// is all this does. Access tokens last 15 minutes, so requiring one left the
// session alive when someone signed out of a tab that had sat idle (and the web
// app clears its tokens as it sends this, so it never had one to send).
router.post("/logout", publicRoute("Sign-out: the refresh token is the credential"), validate(logoutSchema), AuthController.logout);
// A session of its own for the Chrome extension, handed over by the web app's
// /connect-extension page (so Google sign-in works there too).
router.post("/extension-session", authMiddleware, requireAuthenticatedOnly("Own session"), authRateLimiter, AuthController.extensionSession);
router.get("/me", authMiddleware, requireAuthenticatedOnly("Own account"), AuthController.me);
router.patch("/change-password", authMiddleware, requireAuthenticatedOnly("Own password"), validate(changePasswordSchema), AuthController.changePassword);
router.patch("/profile", authMiddleware, requireAuthenticatedOnly("Own profile"), validate(updateProfileSchema), AuthController.updateProfile);
router.patch("/onboarding", authMiddleware, requireAuthenticatedOnly("Own onboarding state"), validate(updateOnboardingSchema), AuthController.updateOnboarding);
router.patch("/notification-sound", authMiddleware, requireAuthenticatedOnly("Own preferences"), validate(updateNotificationSoundSchema), AuthController.updateNotificationSound);
router.patch("/notification-preferences", authMiddleware, requireAuthenticatedOnly("Own preferences"), validate(updateNotificationPreferencesSchema), AuthController.updateNotificationPreferences);

module.exports = router;
