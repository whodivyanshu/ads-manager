import { z } from "zod";

export const brandCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#6366f1"),
  websiteUrl: z.url().max(500).optional().nullable(),
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/).optional().nullable(),
  timezone: z.string().max(64).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});
export type BrandCreateInput = z.infer<typeof brandCreateSchema>;

export const brandUpdateSchema = brandCreateSchema.partial();
export type BrandUpdateInput = z.infer<typeof brandUpdateSchema>;

export const accountUpdateSchema = z.object({
  brandId: z.uuid().nullable().optional(),
  isManaged: z.boolean().optional(),
  loginCustomerId: z
    .string()
    .regex(/^\d{10}$/, "Customer IDs are 10 digits without dashes")
    .nullable()
    .optional(),
});
export type AccountUpdateInput = z.infer<typeof accountUpdateSchema>;

export const accountSyncSchema = z.object({
  scope: z.enum(["full", "structure", "insights", "creatives", "reconciliation"]).default("full"),
  days: z.number().int().min(1).max(90).optional(),
});
