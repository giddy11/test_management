import { z } from "zod"

export const loginSchema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
})

// International format (E.164) — what the API stores, and what a WhatsApp
// click-to-chat link needs. The phone field emits "" until digits are typed.
export const whatsappNumberSchema = z
  .string()
  .min(1, "WhatsApp number is required")
  .regex(/^\+[1-9]\d{6,14}$/, "Enter a valid WhatsApp number")

export const registerSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(100),
  lastName: z.string().min(1, "Last name is required").max(100),
  companyName: z.string().min(1, "Company name is required").max(200),
  email: z.string().email("Enter a valid email"),
  password: z
    .string()
    .min(8, "At least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
  phoneNumber: whatsappNumberSchema,
  address: z.string().max(500).optional().or(z.literal("")),
  city: z.string().max(120).optional().or(z.literal("")),
  state: z.string().max(120).optional().or(z.literal("")),
  country: z.string().max(120).optional().or(z.literal("")),
})

export const createUserSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(100),
  lastName: z.string().min(1, "Last name is required").max(100),
  email: z.string().email("Enter a valid email"),
  // Optional for an admin to fill in (the field emits "" when empty). Someone
  // left without one is asked for it on their next visit.
  phoneNumber: z.string().regex(/^(\+[1-9]\d{6,14})?$/, "Enter a valid WhatsApp number").optional(),
  password: z
    .string()
    .min(8, "At least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
  role: z.enum(["admin", "user"]),
})

export const editUserSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(100),
  lastName: z.string().min(1, "Last name is required").max(100),
  role: z.enum(["admin", "user"]),
})

export const otpCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
})

export const forgotPasswordSchema = z.object({
  email: z.string().email("Enter a valid email"),
})

export const resetPasswordSchema = z.object({
  email: z.string().email("Enter a valid email"),
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
  newPassword: z
    .string()
    .min(8, "At least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
})

export const projectSchema = z.object({
  name: z.string().min(1, "Project name is required").max(200),
  description: z.string().max(2000).optional().or(z.literal("")),
})

export const clientCompanySchema = z.object({
  name: z.string().min(1, "Company name is required").max(200),
  contactEmail: z.string().email("Enter a valid email").optional().or(z.literal("")),
  // Only shown/required when adding a company — on edit these are unused
  // placeholders (see ClientCompanyFormDialog).
  supporterFirstName: z.string().min(1, "First name is required").max(100),
  supporterLastName: z.string().min(1, "Last name is required").max(100),
  supporterEmail: z.string().email("Enter a valid email"),
  supporterPassword: z
    .string()
    .min(8, "At least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
})

export const createSupporterSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(100),
  lastName: z.string().min(1, "Last name is required").max(100),
  email: z.string().email("Enter a valid email"),
  password: z
    .string()
    .min(8, "At least 8 characters")
    .regex(/[A-Z]/, "Must contain an uppercase letter")
    .regex(/[0-9]/, "Must contain a number"),
  isSupportLead: z.boolean().optional(),
})

export type LoginForm = z.infer<typeof loginSchema>
export type RegisterForm = z.infer<typeof registerSchema>
export type ClientCompanyForm = z.infer<typeof clientCompanySchema>
export type CreateSupporterForm = z.infer<typeof createSupporterSchema>
export type CreateUserForm = z.infer<typeof createUserSchema>
export type EditUserForm = z.infer<typeof editUserSchema>
export type ProjectForm = z.infer<typeof projectSchema>
export type OtpCodeForm = z.infer<typeof otpCodeSchema>
export type ForgotPasswordForm = z.infer<typeof forgotPasswordSchema>
export type ResetPasswordForm = z.infer<typeof resetPasswordSchema>
