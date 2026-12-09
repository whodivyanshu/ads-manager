export const PLATFORMS = ["meta", "google"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<Platform, string> = {
  meta: "Meta Ads",
  google: "Google Ads",
};

/**
 * Configured status = what the advertiser set (ACTIVE/PAUSED/ENABLED/REMOVED...).
 * Delivery status = what the platform is actually doing (effective_status / serving_status / primary_status).
 * The two are deliberately kept separate everywhere in AdControl.
 */
export type NormalizedConfiguredStatus = "active" | "paused" | "archived" | "removed" | "unknown";

export function normalizeConfiguredStatus(platform: Platform, status: string | null | undefined): NormalizedConfiguredStatus {
  if (!status) return "unknown";
  const s = status.toUpperCase();
  if (platform === "meta") {
    if (s === "ACTIVE") return "active";
    if (s === "PAUSED") return "paused";
    if (s === "ARCHIVED") return "archived";
    if (s === "DELETED") return "removed";
    return "unknown";
  }
  if (s === "ENABLED") return "active";
  if (s === "PAUSED") return "paused";
  if (s === "REMOVED") return "removed";
  return "unknown";
}

export type StatusTone = "success" | "warning" | "danger" | "neutral" | "info";

const META_DELIVERY_TONES: Record<string, StatusTone> = {
  ACTIVE: "success",
  PAUSED: "neutral",
  CAMPAIGN_PAUSED: "neutral",
  ADSET_PAUSED: "neutral",
  ARCHIVED: "neutral",
  DELETED: "neutral",
  PENDING_REVIEW: "info",
  IN_PROCESS: "info",
  PREAPPROVED: "info",
  DISAPPROVED: "danger",
  WITH_ISSUES: "danger",
  PENDING_BILLING_INFO: "warning",
};

const GOOGLE_DELIVERY_TONES: Record<string, StatusTone> = {
  ELIGIBLE: "success",
  SERVING: "success",
  LEARNING: "info",
  PENDING: "info",
  LIMITED: "warning",
  MISCONFIGURED: "warning",
  NOT_ELIGIBLE: "danger",
  SUSPENDED: "danger",
  PAUSED: "neutral",
  REMOVED: "neutral",
  ENDED: "neutral",
  NONE: "neutral",
};

export function deliveryStatusTone(platform: Platform, deliveryStatus: string | null | undefined): StatusTone {
  if (!deliveryStatus) return "neutral";
  const map = platform === "meta" ? META_DELIVERY_TONES : GOOGLE_DELIVERY_TONES;
  return map[deliveryStatus.toUpperCase()] ?? "neutral";
}

const ENUM_ACRONYMS = new Set(["cpa", "cpc", "cpm", "cpv", "roas", "ctr", "url", "id", "dpa", "pmax", "rsa", "cbo", "abo", "api", "fx"]);

/** TARGET_CPA → "Target CPA", PERFORMANCE_MAX → "Performance Max". */
export function humanizeEnum(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .toLowerCase()
    .split("_")
    .map((w) => (ENUM_ACRONYMS.has(w) ? w.toUpperCase() : w.length ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Entity levels used by analytics, automation and the audit log. */
export const ENTITY_LEVELS = ["account", "campaign", "ad_set", "ad_group", "ad", "keyword", "asset_group"] as const;
export type EntityLevel = (typeof ENTITY_LEVELS)[number];

export const META_LEVELS: EntityLevel[] = ["account", "campaign", "ad_set", "ad"];
export const GOOGLE_LEVELS: EntityLevel[] = ["account", "campaign", "ad_group", "ad", "keyword", "asset_group"];

export function levelSupported(platform: Platform, level: EntityLevel): boolean {
  return (platform === "meta" ? META_LEVELS : GOOGLE_LEVELS).includes(level);
}
