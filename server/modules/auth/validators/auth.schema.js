// modules/auth/validators/auth.schema.js
const { z } = require("zod");
const { CATEGORIES: NOTIFICATION_CATEGORIES } = require("../../notification/domain/notificationPreferences");

const passwordRule = z
  .string()
  .min(8)
  .max(64)
  .regex(/[A-Z]/, "Must contain an uppercase letter")
  .regex(/[0-9]/, "Must contain a number");

const E164 = /^\+[1-9]\d{6,14}$/;

const registerSchema = z.object({
  body: z.object({
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    companyName: z.string().min(1).max(200),
    email: z.string().email(),
    password: passwordRule,
    // Compulsory: teammates reach each other on WhatsApp from a bug, feature
    // request or ticket. E.164 (e.g. "+2348012345678").
    phoneNumber: z.string().regex(E164, "Enter a valid WhatsApp number"),
    // Optional address details.
    address: z.string().max(500).optional(),
    city: z.string().max(120).optional(),
    state: z.string().max(120).optional(),
    country: z.string().max(120).optional(),
    // The plan picked on the pricing page. Free starts on Free; a paid plan
    // (or none) starts a 14-day trial of it.
    plan: z.enum(["free", "standard", "enterprise"]).optional(),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
});

const refreshSchema = z.object({
  body: z.object({ refreshToken: z.string().min(1) }),
});

const logoutSchema = z.object({
  body: z.object({ refreshToken: z.string().min(1) }),
});

const googleSchema = z.object({
  body: z.object({ idToken: z.string().min(1) }),
});

const verifyEmailSchema = z.object({
  body: z.object({
    email: z.string().email(),
    code: z.string().length(6),
  }),
});

const resendVerificationSchema = z.object({
  body: z.object({ email: z.string().email() }),
});

const forgotPasswordSchema = z.object({
  body: z.object({ email: z.string().email() }),
});

const resetPasswordSchema = z.object({
  body: z.object({
    email: z.string().email(),
    code: z.string().length(6),
    newPassword: passwordRule,
  }),
});

const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1),
    newPassword: passwordRule,
  }),
});

const updateProfileSchema = z.object({
  body: z
    .object({
      firstName: z.string().min(1).max(100).optional(),
      lastName: z.string().min(1).max(100).optional(),
      email: z.string().email().optional(),
      // Shown at the top of the sidebar (see AppSidebar.tsx).
      companyName: z.string().min(1).max(200).optional(),
      // E.164 (e.g. "+2348012345678") — same format used elsewhere in the app.
      // Not nullable: the number is compulsory, so it can be changed but never
      // cleared (accounts made before that still have none until they add it).
      phoneNumber: z.string().regex(E164, "Enter a valid WhatsApp number").optional(),
      address: z.string().max(500).nullable().optional(),
      city: z.string().max(120).nullable().optional(),
      state: z.string().max(120).nullable().optional(),
      country: z.string().max(120).nullable().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, {
      message: "At least one field must be provided",
    }),
});

const updateOnboardingSchema = z.object({
  body: z.object({
    completed: z.boolean(),
  }),
});

const updateNotificationSoundSchema = z.object({
  body: z.object({
    enabled: z.boolean(),
  }),
});

// Partial update: only the categories/channels being changed.
const channelPrefsSchema = z
  .object({ inApp: z.boolean().optional(), email: z.boolean().optional() })
  .strict();
const updateNotificationPreferencesSchema = z.object({
  body: z.object({
    preferences: z
      .object(Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, channelPrefsSchema.optional()])))
      .strict(),
  }),
});

module.exports = {
  E164,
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
};
