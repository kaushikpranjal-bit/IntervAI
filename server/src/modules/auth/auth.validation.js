const { z } = require('zod');

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password cannot exceed 128 characters')
  .refine((val) => /[a-z]/.test(val), 'Password must contain at least one lowercase letter')
  .refine((val) => /[A-Z]/.test(val), 'Password must contain at least one uppercase letter')
  .refine((val) => /\d/.test(val), 'Password must contain at least one number')
  .refine((val) => /[^A-Za-z0-9]/.test(val), 'Password must contain at least one special character');

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
  email: z.string().trim().email('Please provide a valid email address').transform((v) => v.toLowerCase()),
  password: strongPasswordSchema,
  // Explicitly accept optional accountRole in body ONLY to reject/ignore privileged escalation cleanly
  accountRole: z.string().optional()
});

const loginSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Password is required').max(128)
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10).optional()
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').transform((v) => v.toLowerCase())
});

const resetPasswordSchema = z.object({
  token: z.string().min(16, 'Invalid reset token'),
  password: strongPasswordSchema
});

const verifyEmailSchema = z.object({
  token: z.string().min(16, 'Invalid verification token')
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  preferences: z
    .object({
      preferredLanguage: z.string().max(40).optional(),
      preferredCameraLabel: z.string().max(120).optional(),
      preferredMicLabel: z.string().max(120).optional(),
      emailNotifications: z.boolean().optional()
    })
    .optional()
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: strongPasswordSchema
});

module.exports = {
  strongPasswordSchema,
  registerSchema,
  loginSchema,
  refreshSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  updateProfileSchema,
  changePasswordSchema
};
