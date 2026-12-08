import { z } from "zod";

export const loginSchema = z.object({
  email: z.email().max(254).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1).max(256),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const passwordSchema = z
  .string()
  .min(12, "Use at least 12 characters")
  .max(256)
  .refine((p) => /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p), "Use upper- and lower-case letters and a number");

export const setupSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.email().max(254).transform((v) => v.toLowerCase().trim()),
  password: passwordSchema,
});
export type SetupInput = z.infer<typeof setupSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});
