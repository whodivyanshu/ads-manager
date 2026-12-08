/**
 * SANDBOX WORLD — a simulated advertising universe used ONLY when META_PROVIDER_MODE / GOOGLE_ADS_PROVIDER_MODE
 * is "sandbox" (rejected when NODE_ENV=production). It lets the whole product (OAuth, discovery, sync, editing,
 * automation, AI) be exercised end-to-end without real advertising accounts. Nothing here is ever presented as
 * real data: the UI shows a persistent "Sandbox data" banner whenever a sandbox provider is active.
 *
 * Structure lives in a JSON file (SANDBOX_STATE_DIR/world.json) so the API and worker processes share it.
 * Performance metrics are a deterministic function of (entity, date, configuration), so every process and every
 * re-sync produce identical numbers, and changes (pausing, budget edits) affect delivery from the day they happen.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDays, todayInTimezone } from "@adcontrol/shared";
import { jitter, rnd, roundStochastic } from "./random";

export interface InactiveRange {
  from: string;
  to: string | null;
}

export interface Perf {
  /** Quality multiplier (CTR / CVR). */
  q: number;
  /** Relative share of the parent budget. */
  w: number;
  /** Conversion-rate trend: multiplier applied from `days` days ago. */
  cvrTrend?: { days: number; factor: number };
  /** Spend trend multiplier applied from `days` days ago. */
  spendTrend?: { days: number; factor: number };
}

export interface Lifecycle {
  createdDate: string;
  inactive: InactiveRange[];
}

// ---------------- Meta ----------------
export interface SMetaAccount {
  id: string; // act_...
  account_id: string;
  name: string;
  currency: string;
  timezone_name: string;
  timezone_offset_hours_utc: number;
  account_status: number;
  businessId: string | null;
  brand: BrandKey;
  amount_spent?: string;
}
export interface SMetaCampaign extends Lifecycle {
  id: string;
  accountId: string;
  name: string;
  objective: string;
  status: string;
  buying_type: string;
  bid_strategy: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
  special_ad_categories: string[];
  start_time: string;
  stop_time: string | null;
  created_time: string;
  updated_time: string;
  perf: Perf;
}
export interface SMetaAdSet extends Lifecycle {
  id: string;
  accountId: string;
  campaignId: string;
  name: string;
  status: string;
  daily_budget: number | null;
  lifetime_budget: number | null;
  bid_strategy: string | null;
  bid_amount: number | null;
  billing_event: string;
  optimization_goal: string;
  destination_type: string | null;
  targeting: Record<string, unknown>;
  promoted_object: Record<string, unknown> | null;
  start_time: string;
  end_time: string | null;
  created_time: string;
  updated_time: string;
  perf: Perf;
}
export interface SMetaAd extends Lifecycle {
  id: string;
  accountId: string;
  campaignId: string;
  adsetId: string;
  creativeId: string;
  name: string;
  status: string;
  review: "APPROVED" | "DISAPPROVED" | "PENDING_REVIEW";
  created_time: string;
  updated_time: string;
  perf: Perf;
}
export interface SMetaCreative {
  id: string;
  accountId: string;
  name: string;
  format: "image" | "video" | "carousel";
  title: string;
  body: string;
  link_url: string;
  call_to_action_type: string;
  image_hash: string | null;
  video_id: string | null;
  object_story_spec: Record<string, unknown>;
  url_tags: string | null;
  created_time: string;
}

// ---------------- Google ----------------
export interface SGCustomer {
  id: string;
  name: string;
  currency: string;
  timeZone: string;
  manager: boolean;
  testAccount: boolean;
  status: string;
  managerId: string | null;
  directAccess: boolean;
  brand: BrandKey | null;
}
export interface SGBudget {
  id: string;
  customerId: string;
  name: string;
  amountMicros: number;
  deliveryMethod: string;
  explicitlyShared: boolean;
}
export interface SGCampaign extends Lifecycle {
  id: string;
  customerId: string;
  name: string;
  status: string;
  channel: string;
  subType: string | null;
  bidding: string;
  targetCpaMicros: number | null;
  targetRoas: number | null;
  budgetId: string;
  startDate: string;
  endDate: string | null;
  networkSettings: Record<string, boolean> | null;
  shoppingSetting: Record<string, unknown> | null;
  perf: Perf;
}
export interface SGAdGroup extends Lifecycle {
  id: string;
  customerId: string;
  campaignId: string;
  name: string;
  status: string;
  type: string;
  cpcBidMicros: number | null;
  perf: Perf;
}
export interface SGAd extends Lifecycle {
  id: string;
  customerId: string;
  adGroupId: string;
  campaignId: string;
  status: string;
  type: string;
  finalUrls: string[];
  headlines: { text: string; pinnedField?: string }[];
  descriptions: { text: string; pinnedField?: string }[];
  path1: string | null;
  path2: string | null;
  approval: string;
  adStrength: string;
  perf: Perf;
}
export interface SGCriterion extends Lifecycle {
  id: string;
  customerId: string;
  adGroupId: string;
  campaignId: string;
  text: string;
  matchType: string;
  negative: boolean;
  status: string;
  cpcBidMicros: number | null;
  qualityScore: number | null;
  perf: Perf;
}
export interface SGCampaignCriterion {
  id: string;
  customerId: string;
  campaignId: string;
  type: string;
  negative: boolean;
  status: string;
  keyword?: { text: string; matchType: string };
  location?: string;
  language?: string;
  device?: string;
  bidModifier?: number | null;
}
export interface SGAssetGroup extends Lifecycle {
  id: string;
  customerId: string;
  campaignId: string;
  name: string;
  status: string;
  finalUrls: string[];
  path1: string | null;
  path2: string | null;
  adStrength: string;
  perf: Perf;
}
export interface SGAsset {
  id: string;
  customerId: string;
  name: string | null;
  type: string;
  text?: string;
  imageUrl?: string;
  width?: number;
  height?: number;
  youtubeVideoId?: string;
}
export interface SGAssetGroupAsset {
  assetGroupId: string;
  assetId: string;
  customerId: string;
  fieldType: string;
  status: string;
}
export interface SGUserList {
  id: string;
  customerId: string;
  name: string;
  type: string;
  membershipStatus: string;
  sizeForDisplay: number;
  sizeForSearch: number;
  description: string;
}

export type BrandKey = "balloon" | "wintage" | "dayones" | "other";

export interface SandboxWorld {
  version: 2;
  anchorDate: string;
  counter: number;
  meta: {
    user: { id: string; name: string };
    businesses: { id: string; name: string; verification_status: string; created_time: string }[];
    pages: { id: string; name: string; instagram?: { id: string; username: string } }[];
    accounts: SMetaAccount[];
    campaigns: SMetaCampaign[];
    adsets: SMetaAdSet[];
    ads: SMetaAd[];
    creatives: SMetaCreative[];
    audiences: { id: string; accountId: string; name: string; subtype: string; description: string; lower: number; upper: number; retention_days: number | null }[];
    images: Record<string, { hash: string; name: string; accountId: string }>;
    videos: Record<string, { id: string; title: string; accountId: string }>;
    reportRuns: Record<string, { accountId: string; params: Record<string, string>; createdAt: number }>;
    codes: Record<string, number>;
  };
  google: {
    user: { sub: string; email: string; name: string };
    codes: Record<string, number>;
    refreshTokens: string[];
    customers: SGCustomer[];
    budgets: SGBudget[];
    campaigns: SGCampaign[];
    adGroups: SGAdGroup[];
    ads: SGAd[];
    criteria: SGCriterion[];
    campaignCriteria: SGCampaignCriterion[];
    assetGroups: SGAssetGroup[];
    assets: SGAsset[];
    assetGroupAssets: SGAssetGroupAsset[];
    userLists: SGUserList[];
  };
}

// ======================================================================================
// Persistence
// ======================================================================================

let cache: { world: SandboxWorld; mtime: number; file: string } | null = null;

function fileFor(dir: string) {
  return join(dir, "world.json");
}

export function loadWorld(dir: string, appUrl: string): SandboxWorld {
  const file = fileFor(dir);
  if (cache && cache.file === file) {
    try {
      const m = statSync(file).mtimeMs;
      if (m === cache.mtime) return cache.world;
    } catch {
      /* fallthrough to reload */
    }
  }
  if (existsSync(file)) {
    try {
      const world = JSON.parse(readFileSync(file, "utf8")) as SandboxWorld;
      if (world.version === 2) {
        cache = { world, mtime: statSync(file).mtimeMs, file };
        return world;
      }
    } catch {
      /* corrupted → regenerate */
    }
  }
  const world = generateWorld(appUrl);
  saveWorld(dir, world);
  return world;
}

export function saveWorld(dir: string, world: SandboxWorld) {
  mkdirSync(dir, { recursive: true });
  const file = fileFor(dir);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(world));
  renameSync(tmp, file);
  cache = { world, mtime: statSync(file).mtimeMs, file };
}

export function resetWorldCache() {
  cache = null;
}

export function nextId(world: SandboxWorld, prefix: string): string {
  world.counter += 1;
  return `${prefix}${String(world.counter).padStart(6, "0")}`;
}

// ======================================================================================
// Lifecycle helpers
// ======================================================================================

export function isActiveOn(entity: Lifecycle, date: string): boolean {
  if (date < entity.createdDate) return false;
  for (const r of entity.inactive) if (date >= r.from && (r.to === null || date <= r.to)) return false;
  return true;
}

/** Records a status transition so that delivery stops/starts from the day of the change. */
export function applyStatusChange(entity: Lifecycle & { status: string }, newStatus: string, timezone: string) {
  const today = todayInTimezone(timezone);
  const activeValues = new Set(["ACTIVE", "ENABLED"]);
  const wasActive = activeValues.has(entity.status);
  const willBeActive = activeValues.has(newStatus);
  if (wasActive && !willBeActive) {
    // Delivery stops from tomorrow (today keeps what was already delivered).
    entity.inactive.push({ from: addDays(today, 1), to: null });
  } else if (!wasActive && willBeActive) {
    const open = entity.inactive.find((r) => r.to === null);
    if (open) {
      open.to = addDays(today, -1);
      if (open.to < open.from) entity.inactive = entity.inactive.filter((r) => r !== open);
    }
  }
  entity.status = newStatus;
}

function hourFraction(timezone: string, now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 12);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return Math.max(0.02, (h * 60 + m) / 1440);
}

function dayFactor(date: string, key: string, timezone: string, today: string): number {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekly = dow === 0 || dow === 6 ? 1.12 : dow === 1 ? 0.94 : 1;
  const partial = date === today ? hourFraction(timezone) : 1;
  return weekly * jitter(`${key}|day|${date}`, 0.12) * partial;
}

function daysAgo(date: string, today: string): number {
  return Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
}

function trendFactor(t: { days: number; factor: number } | undefined, date: string, today: string): number {
  if (!t) return 1;
  return daysAgo(date, today) < t.days ? t.factor : 1;
}

// ======================================================================================
// Brand economics (used only to shape simulated numbers)
// ======================================================================================

interface Economics {
  cpm: number; // per 1000 impressions, account currency
  ctr: number;
  cvr: number; // purchase / link click
  aov: number;
  searchCpc: number;
}

const ECONOMICS: Record<BrandKey, Economics> = {
  balloon: { cpm: 165, ctr: 0.0135, cvr: 0.021, aov: 1499, searchCpc: 14 },
  wintage: { cpm: 11.5, ctr: 0.0105, cvr: 0.017, aov: 189, searchCpc: 1.9 },
  dayones: { cpm: 190, ctr: 0.0125, cvr: 0.019, aov: 2299, searchCpc: 17 },
  other: { cpm: 150, ctr: 0.01, cvr: 0.012, aov: 999, searchCpc: 10 },
};

// ======================================================================================
// Meta metrics engine
// ======================================================================================

export interface MetaDay {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  lpv: number;
  atc: number;
  ic: number;
  purchases: number;
  value: number;
  videoViews: number;
  leads: number;
  engagements: number;
}

export function metaMinorFactor(currency: string) {
  return ["JPY", "KRW", "VND", "CLP", "ISK", "TWD", "HUF", "COP", "IDR", "PYG", "CRC"].includes(currency) ? 1 : 100;
}

/** Effective daily budget (account currency units) an ad set can spend on a date. */
function metaAdSetBudget(world: SandboxWorld, account: SMetaAccount, campaign: SMetaCampaign, adset: SMetaAdSet, date: string): number {
  const minor = metaMinorFactor(account.currency);
  if (campaign.daily_budget || campaign.lifetime_budget) {
    const total = campaign.daily_budget ? campaign.daily_budget / minor : (campaign.lifetime_budget ?? 0) / minor / 30;
    const siblings = world.meta.adsets.filter((s) => s.campaignId === campaign.id && s.status === "ACTIVE" && isActiveOn(s, date));
    const wsum = siblings.reduce((a, s) => a + s.perf.w, 0) || 1;
    return (total * adset.perf.w) / wsum;
  }
  if (adset.daily_budget) return adset.daily_budget / minor;
  if (adset.lifetime_budget) return adset.lifetime_budget / minor / 30;
  return 0;
}

export function metaAdDay(world: SandboxWorld, ad: SMetaAd, date: string): MetaDay | null {
  const account = world.meta.accounts.find((a) => a.id === ad.accountId);
  const campaign = world.meta.campaigns.find((c) => c.id === ad.campaignId);
  const adset = world.meta.adsets.find((s) => s.id === ad.adsetId);
  if (!account || !campaign || !adset) return null;
  const today = todayInTimezone(account.timezone_name);
  if (date > today) return null;
  if (ad.review === "DISAPPROVED" || ad.review === "PENDING_REVIEW") return null;
  if (!isActiveOn(campaign, date) || !isActiveOn(adset, date) || !isActiveOn(ad, date)) return null;
  if (account.account_status !== 1) return null;
  const budget = metaAdSetBudget(world, account, campaign, adset, date);
  if (budget <= 0) return null;
  const siblings = world.meta.ads.filter((a) => a.adsetId === adset.id && a.review === "APPROVED" && isActiveOn(a, date));
  const wsum = siblings.reduce((s, a) => s + a.perf.w, 0) || 1;
  const k = `meta|${ad.id}|${date}`;
  const eco = ECONOMICS[account.brand];
  const utilisation = 0.78 + rnd(`${k}|util`) * 0.2;
  const spend = Math.round(((budget * ad.perf.w) / wsum) * utilisation * dayFactor(date, ad.id, account.timezone_name, today) * trendFactor(campaign.perf.spendTrend, date, today) * 100) / 100;
  if (spend <= 0) return null;
  const q = ad.perf.q * adset.perf.q;
  const objective = campaign.objective;
  const cpm = eco.cpm * jitter(`${k}|cpm`, 0.15) * (objective === "OUTCOME_AWARENESS" ? 0.45 : objective === "OUTCOME_ENGAGEMENT" ? 0.6 : 1);
  const impressions = Math.max(1, Math.round((spend / cpm) * 1000));
  const frequency = 1.25 + rnd(`${k}|freq`) * 1.1;
  const reach = Math.max(1, Math.round(impressions / frequency));
  const ctr = eco.ctr * q * jitter(`${k}|ctr`, 0.2) * (objective === "OUTCOME_TRAFFIC" ? 1.35 : objective === "OUTCOME_AWARENESS" ? 0.5 : 1);
  const clicks = roundStochastic(impressions * ctr * 1.45, `${k}|clicks`);
  const linkClicks = Math.min(clicks, roundStochastic(impressions * ctr, `${k}|lc`));
  const lpv = roundStochastic(linkClicks * 0.74, `${k}|lpv`);
  const salesObjective = objective === "OUTCOME_SALES";
  const cvr = eco.cvr * q * jitter(`${k}|cvr`, 0.35) * trendFactor(campaign.perf.cvrTrend, date, today) * (salesObjective ? 1 : objective === "OUTCOME_TRAFFIC" ? 0.45 : 0.15);
  const purchases = roundStochastic(linkClicks * cvr, `${k}|purch`);
  const atc = Math.max(purchases, roundStochastic(lpv * 0.11 * q, `${k}|atc`));
  const ic = Math.max(purchases, Math.min(atc, roundStochastic(atc * 0.55, `${k}|ic`)));
  const value = Math.round(purchases * eco.aov * jitter(`${k}|aov`, 0.25) * 100) / 100;
  const creative = world.meta.creatives.find((c) => c.id === ad.creativeId);
  const videoViews = creative?.format === "video" ? roundStochastic(impressions * 0.27, `${k}|vv`) : 0;
  const leads = objective === "OUTCOME_LEADS" ? roundStochastic(linkClicks * 0.09 * q, `${k}|leads`) : 0;
  const engagements = roundStochastic(impressions * 0.018 * q, `${k}|eng`);
  return { spend, impressions, reach, clicks, linkClicks, lpv, atc, ic, purchases, value, videoViews, leads, engagements };
}

export function sumMetaDays(days: MetaDay[]): MetaDay {
  const out: MetaDay = { spend: 0, impressions: 0, reach: 0, clicks: 0, linkClicks: 0, lpv: 0, atc: 0, ic: 0, purchases: 0, value: 0, videoViews: 0, leads: 0, engagements: 0 };
  for (const d of days) for (const k of Object.keys(out) as (keyof MetaDay)[]) out[k] += d[k];
  out.spend = Math.round(out.spend * 100) / 100;
  out.value = Math.round(out.value * 100) / 100;
  // Reach is not additive: apply an audience-overlap factor when combining.
  if (days.length > 1) out.reach = Math.round(out.reach * 0.86);
  return out;
}

// ======================================================================================
// Google metrics engine
// ======================================================================================

export interface GoogleDay {
  costMicros: number;
  impressions: number;
  clicks: number;
  conversions: number;
  value: number;
  allConversions: number;
  allValue: number;
  /** search impression share inputs (campaign level) */
  eligibleImpressions: number;
  budgetLostShare: number;
}

const CHANNEL_SHAPE: Record<string, { cpcFactor: number; ctr: number; cvr: number }> = {
  SEARCH: { cpcFactor: 1, ctr: 0.062, cvr: 0.032 },
  SHOPPING: { cpcFactor: 0.6, ctr: 0.011, cvr: 0.024 },
  PERFORMANCE_MAX: { cpcFactor: 0.55, ctr: 0.009, cvr: 0.027 },
  DISPLAY: { cpcFactor: 0.25, ctr: 0.0045, cvr: 0.006 },
  DEMAND_GEN: { cpcFactor: 0.3, ctr: 0.0075, cvr: 0.008 },
  VIDEO: { cpcFactor: 0.2, ctr: 0.004, cvr: 0.003 },
};

/** Leaf = ad group (most channels) or asset group (Performance Max). */
export function googleLeafDay(world: SandboxWorld, leaf: SGAdGroup | SGAssetGroup, date: string): GoogleDay | null {
  const campaign = world.google.campaigns.find((c) => c.id === leaf.campaignId);
  const customer = world.google.customers.find((c) => c.id === leaf.customerId);
  if (!campaign || !customer) return null;
  const today = todayInTimezone(customer.timeZone);
  if (date > today || customer.status !== "ENABLED") return null;
  if (date < campaign.startDate || (campaign.endDate && date > campaign.endDate)) return null;
  if (!isActiveOn(campaign, date) || !isActiveOn(leaf, date)) return null;
  const budget = world.google.budgets.find((b) => b.id === campaign.budgetId);
  if (!budget) return null;
  const isPmax = campaign.channel === "PERFORMANCE_MAX";
  const siblings = isPmax
    ? world.google.assetGroups.filter((g) => g.campaignId === campaign.id && isActiveOn(g, date))
    : world.google.adGroups.filter((g) => g.campaignId === campaign.id && isActiveOn(g, date));
  const wsum = siblings.reduce((s, g) => s + g.perf.w, 0) || 1;
  // Ad groups without any active ad cannot serve (except PMax asset groups).
  if (!isPmax && !world.google.ads.some((a) => a.adGroupId === leaf.id && isActiveOn(a, date) && a.approval !== "DISAPPROVED")) return null;
  const k = `google|${leaf.id}|${date}`;
  const eco = ECONOMICS[customer.brand ?? "other"];
  const shape = CHANNEL_SHAPE[campaign.channel] ?? CHANNEL_SHAPE.SEARCH!;
  const dailyBudget = budget.amountMicros / 1_000_000;
  const utilisation = 0.8 + rnd(`${k}|util`) * 0.18;
  const spendUnits = ((dailyBudget * leaf.perf.w) / wsum) * utilisation * dayFactor(date, leaf.id, customer.timeZone, today) * trendFactor(campaign.perf.spendTrend, date, today);
  const costMicros = Math.round(spendUnits * 1_000_000 / 10_000) * 10_000;
  if (costMicros <= 0) return null;
  const q = leaf.perf.q * campaign.perf.q;
  const cpc = eco.searchCpc * shape.cpcFactor * jitter(`${k}|cpc`, 0.18) / Math.sqrt(q);
  const clicks = Math.max(1, roundStochastic(spendUnits / cpc, `${k}|clicks`));
  const ctr = shape.ctr * q * jitter(`${k}|ctr`, 0.2);
  const impressions = Math.max(clicks, Math.round(clicks / ctr));
  const cvr = shape.cvr * q * jitter(`${k}|cvr`, 0.3) * trendFactor(campaign.perf.cvrTrend, date, today);
  const conversions = Math.round(clicks * cvr * 100) / 100;
  const value = Math.round(conversions * eco.aov * jitter(`${k}|aov`, 0.2) * 100) / 100;
  const allConversions = Math.round(conversions * (1.4 + rnd(`${k}|allc`) * 0.5) * 100) / 100;
  const allValue = Math.round(value * 1.08 * 100) / 100;
  const share = 0.42 + rnd(`${campaign.id}|is|${date}`) * 0.4;
  const budgetLostShare = utilisation > 0.93 ? 0.08 + rnd(`${campaign.id}|bl|${date}`) * 0.2 : rnd(`${campaign.id}|bl|${date}`) * 0.06;
  return { costMicros, impressions, clicks, conversions, value, allConversions, allValue, eligibleImpressions: Math.round(impressions / share), budgetLostShare };
}

// ======================================================================================
// World generation
// ======================================================================================

const META_PAGE = { balloon: "101000000000001", wintage: "102000000000001", dayones: "103000000000001" } as const;

export function sandboxMediaUrl(appUrl: string, key: string) {
  return `${appUrl.replace(/\/$/, "")}/api/sandbox/media/${encodeURIComponent(key)}.svg`;
}

function generateWorld(appUrl: string): SandboxWorld {
  const anchor = todayInTimezone("UTC");
  const d = (n: number) => addDays(anchor, -n);
  const iso = (n: number) => `${d(n)}T09:30:00+0000`;
  const w: SandboxWorld = {
    version: 2,
    anchorDate: anchor,
    counter: 1000,
    meta: {
      user: { id: "10160000000000001", name: "Sandbox Marketing Lead" },
      businesses: [
        { id: "910000000000001", name: "Balloon Clothing Pvt Ltd", verification_status: "verified", created_time: iso(900) },
        { id: "920000000000001", name: "Wintage Leather LLC", verification_status: "verified", created_time: iso(800) },
        { id: "930000000000001", name: "DayOnes Retail", verification_status: "not_verified", created_time: iso(400) },
      ],
      pages: [
        { id: META_PAGE.balloon, name: "Balloon Clothing", instagram: { id: "178410000000001", username: "balloonclothing" } },
        { id: META_PAGE.wintage, name: "Wintage Leather", instagram: { id: "178420000000001", username: "wintageleather" } },
        { id: META_PAGE.dayones, name: "DayOnes", instagram: { id: "178430000000001", username: "dayones.in" } },
      ],
      accounts: [
        { id: "act_1010000001", account_id: "1010000001", name: "Balloon Clothing – India", currency: "INR", timezone_name: "Asia/Kolkata", timezone_offset_hours_utc: 5.5, account_status: 1, businessId: "910000000000001", brand: "balloon" },
        { id: "act_1010000002", account_id: "1010000002", name: "Balloon Clothing – Kids", currency: "INR", timezone_name: "Asia/Kolkata", timezone_offset_hours_utc: 5.5, account_status: 1, businessId: "910000000000001", brand: "balloon" },
        { id: "act_1020000001", account_id: "1020000001", name: "Wintage Leather – US", currency: "USD", timezone_name: "America/New_York", timezone_offset_hours_utc: -5, account_status: 1, businessId: "920000000000001", brand: "wintage" },
        { id: "act_1030000001", account_id: "1030000001", name: "DayOnes – India", currency: "INR", timezone_name: "Asia/Kolkata", timezone_offset_hours_utc: 5.5, account_status: 1, businessId: "930000000000001", brand: "dayones" },
        { id: "act_1090000001", account_id: "1090000001", name: "Agency Test Account", currency: "INR", timezone_name: "Asia/Kolkata", timezone_offset_hours_utc: 5.5, account_status: 1, businessId: null, brand: "other" },
      ],
      campaigns: [],
      adsets: [],
      ads: [],
      creatives: [],
      audiences: [],
      images: {},
      videos: {},
      reportRuns: {},
      codes: {},
    },
    google: {
      user: { sub: "108000000000000000001", email: "ads.sandbox@example.com", name: "Sandbox Ads Manager" },
      codes: {},
      refreshTokens: [],
      customers: [
        { id: "9990001111", name: "AdControl Sandbox MCC", currency: "INR", timeZone: "Asia/Kolkata", manager: true, testAccount: false, status: "ENABLED", managerId: null, directAccess: true, brand: null },
        { id: "2010000001", name: "Balloon Clothing – Google", currency: "INR", timeZone: "Asia/Kolkata", manager: false, testAccount: false, status: "ENABLED", managerId: "9990001111", directAccess: false, brand: "balloon" },
        { id: "2020000001", name: "Wintage Leather – Google US", currency: "USD", timeZone: "America/New_York", manager: false, testAccount: false, status: "ENABLED", managerId: "9990001111", directAccess: false, brand: "wintage" },
        { id: "2030000001", name: "DayOnes – Google", currency: "INR", timeZone: "Asia/Kolkata", manager: false, testAccount: false, status: "ENABLED", managerId: "9990001111", directAccess: false, brand: "dayones" },
        { id: "2040000001", name: "Legacy Agency Account", currency: "INR", timeZone: "Asia/Kolkata", manager: false, testAccount: true, status: "ENABLED", managerId: null, directAccess: true, brand: "other" },
      ],
      budgets: [],
      campaigns: [],
      adGroups: [],
      ads: [],
      criteria: [],
      campaignCriteria: [],
      assetGroups: [],
      assets: [],
      assetGroupAssets: [],
      userLists: [],
    },
  };

  // ---------------- Meta structure ----------------
  type AdSpec = { name: string; format: SMetaCreative["format"]; q?: number; w?: number; review?: SMetaAd["review"]; title: string; body: string };
  type AdSetSpec = { name: string; budget?: number; q?: number; w?: number; status?: string; pausedDaysAgo?: number; targeting: Record<string, unknown>; goal?: string; ads: AdSpec[] };
  type CampSpec = {
    account: string;
    name: string;
    objective: string;
    cbo?: number;
    status?: string;
    pausedDaysAgo?: number;
    created: number;
    q?: number;
    cvrTrend?: Perf["cvrTrend"];
    spendTrend?: Perf["spendTrend"];
    bid?: string;
    adsets: AdSetSpec[];
  };
  const landing: Record<string, string> = {
    act_1010000001: "https://balloonclothing.example/collections/new",
    act_1010000002: "https://balloonclothing.example/kids",
    act_1020000001: "https://wintageleather.example/jackets",
    act_1030000001: "https://dayones.example/sneakers",
    act_1090000001: "https://agency.example/test",
  };
  const pageFor = (acc: string) => (acc.startsWith("act_101") ? META_PAGE.balloon : acc.startsWith("act_102") ? META_PAGE.wintage : META_PAGE.dayones);
  const IN = (min: number, max: number, extra: Record<string, unknown> = {}) => ({ geo_locations: { countries: ["IN"] }, age_min: min, age_max: max, ...extra });
  const US = (min: number, max: number, extra: Record<string, unknown> = {}) => ({ geo_locations: { countries: ["US"] }, age_min: min, age_max: max, ...extra });
  const interests = (...names: string[]) => ({ flexible_spec: [{ interests: names.map((n, i) => ({ id: `600${3000 + i}${n.length}`, name: n })) }] });
  const custom = (name: string) => ({ custom_audiences: [{ id: "238000000000001", name }] });

  const camps: CampSpec[] = [
    {
      account: "act_1010000001", name: "BC | Prospecting | Advantage+ Sales", objective: "OUTCOME_SALES", cbo: 25000, created: 140, q: 1.05,
      adsets: [
        { name: "Broad – 18-44 – India", w: 1.4, targeting: IN(18, 44), ads: [
          { name: "Summer Drop – Carousel", format: "carousel", q: 1.1, title: "The Summer Drop is here", body: "Breathable cotton tees, co-ords and shorts. Free shipping over ₹999." },
          { name: "Oversized Tees – Video", format: "video", q: 1.2, title: "Oversized. Over-loved.", body: "Our bestselling oversized tees in 12 new colours." },
          { name: "UGC Review – Reel", format: "video", q: 0.9, title: "Real fits, real people", body: "See why 50,000+ customers love Balloon." },
        ] },
        { name: "Interest – Streetwear & Sneakers", w: 1, targeting: IN(18, 34, interests("Streetwear", "Sneakers", "Hip hop fashion")), ads: [
          { name: "Graphic Tees – Static", format: "image", q: 1, title: "Wear your vibe", body: "New graphic tees drop every Friday." },
          { name: "Co-ord Sets – Carousel", format: "carousel", q: 0.95, title: "Co-ords for every plan", body: "Mix, match, repeat." },
        ] },
      ],
    },
    {
      account: "act_1010000001", name: "BC | Retargeting | Catalog DPA", objective: "OUTCOME_SALES", created: 200, q: 1.35,
      adsets: [
        { name: "Website visitors 30d", budget: 8000, targeting: IN(18, 55, custom("Website visitors 30d")), ads: [
          { name: "DPA – Viewed products", format: "carousel", q: 1.2, title: "Still thinking about it?", body: "Your picks are waiting. Easy 15-day returns." },
        ] },
        { name: "Add to cart 14d", budget: 5000, q: 1.3, targeting: IN(18, 55, custom("Add to cart 14d")), ads: [
          { name: "Cart reminder – 10% off", format: "image", q: 1.25, title: "Complete your order – 10% off", body: "Use code BACK10 at checkout. Today only." },
        ] },
      ],
    },
    {
      account: "act_1010000001", name: "BC | Awareness | Reels Reach", objective: "OUTCOME_AWARENESS", cbo: 6000, created: 90, status: "PAUSED", pausedDaysAgo: 12,
      adsets: [{ name: "Reels – Broad India", goal: "REACH", targeting: IN(18, 40, { publisher_platforms: ["instagram"] }), ads: [
        { name: "Brand film 15s", format: "video", q: 1, title: "Balloon. Made to move.", body: "Comfort that keeps up with you." },
      ] }],
    },
    {
      account: "act_1010000001", name: "BC | Traffic | New Arrivals", objective: "OUTCOME_TRAFFIC", created: 60, cvrTrend: { days: 7, factor: 0.45 }, q: 0.95,
      adsets: [{ name: "Lookalike 1% purchasers", budget: 4000, goal: "LANDING_PAGE_VIEWS", targeting: IN(18, 44, custom("LAL 1% Purchasers")), ads: [
        { name: "New arrivals – Static", format: "image", q: 0.9, title: "Just landed", body: "Fresh styles for the new season." },
        { name: "New arrivals – Video", format: "video", q: 1, title: "Just landed", body: "Fresh styles for the new season." },
      ] }],
    },
    {
      account: "act_1010000002", name: "BC Kids | Sales | Back to School", objective: "OUTCOME_SALES", cbo: 7000, created: 45, q: 0.9,
      adsets: [{ name: "Parents 25-45", targeting: IN(25, 45, interests("Parenting", "Kids clothing")), ads: [
        { name: "School essentials – Carousel", format: "carousel", q: 1, title: "Back-to-school, sorted", body: "Soft, durable kidswear from ₹399." },
        { name: "Kids fit check – Video", format: "video", q: 0.85, review: "DISAPPROVED", title: "Fit check!", body: "Mini styles, maxi comfort." },
      ] }],
    },
    {
      account: "act_1020000001", name: "WL | Prospecting | Leather Jackets", objective: "OUTCOME_SALES", cbo: 900, created: 160, q: 1.1,
      adsets: [
        { name: "Broad US 25-54", w: 1.3, targeting: US(25, 54), ads: [
          { name: "Biker jacket – Video", format: "video", q: 1.2, title: "Built to age beautifully", body: "Full-grain leather jackets, hand-finished. Free US shipping." },
          { name: "Craftsmanship – Carousel", format: "carousel", q: 1, title: "Made by hand", body: "Every jacket takes 18 hours to make." },
        ] },
        { name: "Interest – Motorcycles & Menswear", targeting: US(25, 54, interests("Motorcycles", "Menswear", "Leather")), ads: [
          { name: "Rider series – Static", format: "image", q: 0.95, title: "The Rider Series", body: "Armour-ready leather for every season." },
        ] },
      ],
    },
    {
      account: "act_1020000001", name: "WL | Retargeting | DPA", objective: "OUTCOME_SALES", created: 300, q: 1.4,
      adsets: [{ name: "Viewed or added to cart 30d", budget: 300, targeting: US(21, 65, custom("Engaged shoppers 30d")), ads: [
        { name: "DPA – Dynamic catalog", format: "carousel", q: 1.3, title: "Your jacket is waiting", body: "Free returns and lifetime repairs." },
      ] }],
    },
    {
      account: "act_1020000001", name: "WL | Holiday Gifting", objective: "OUTCOME_SALES", cbo: 450, created: 25, spendTrend: { days: 2, factor: 2.3 }, q: 0.85,
      adsets: [{ name: "Gift buyers – US", targeting: US(28, 60, interests("Gifts", "Luxury goods")), ads: [
        { name: "Gift guide – Carousel", format: "carousel", q: 0.9, title: "Gifts that last a lifetime", body: "Wallets, belts and bags from $49." },
        { name: "Gift wrap – Static", format: "image", q: 0.8, title: "Free gift wrapping", body: "Order by Dec 18 for Christmas delivery." },
      ] }],
    },
    {
      account: "act_1020000001", name: "WL | Leads | Custom Orders", objective: "OUTCOME_LEADS", created: 120, status: "PAUSED", pausedDaysAgo: 30,
      adsets: [{ name: "Custom order enquiries", budget: 120, goal: "LEAD_GENERATION", targeting: US(25, 60), ads: [
        { name: "Bespoke – Lead form", format: "image", q: 1, title: "Design your own jacket", body: "Tell us your measurements – we'll do the rest." },
      ] }],
    },
    {
      account: "act_1030000001", name: "D1 | Sales | Everyday Sneakers", objective: "OUTCOME_SALES", cbo: 18000, created: 110, q: 1.0,
      adsets: [
        { name: "Broad 18-40", w: 1.2, targeting: IN(18, 40), ads: [
          { name: "Cloud sole – Video", format: "video", q: 1.15, title: "Walk on clouds", body: "All-day comfort sneakers. 30-day trial." },
          { name: "Colourways – Carousel", format: "carousel", q: 1, title: "12 colourways. 1 favourite.", body: "Find yours." },
        ] },
        { name: "Runners & gym-goers", targeting: IN(20, 40, interests("Running", "Fitness and wellness")), ads: [
          { name: "Performance – Static", format: "image", q: 0.9, title: "Built for 10,000 steps", body: "Lightweight, breathable, made in India." },
        ] },
      ],
    },
    {
      account: "act_1030000001", name: "D1 | Retargeting | Cart Abandoners", objective: "OUTCOME_SALES", created: 180, q: 1.3,
      adsets: [{ name: "ATC 7d – exclude purchasers", budget: 6000, targeting: IN(18, 55, custom("ATC 7d")), ads: [
        { name: "Free socks with every order", format: "image", q: 1.2, title: "Free socks, today only", body: "Complete your order and get a free pair." },
      ] }],
    },
    {
      account: "act_1030000001", name: "D1 | Engagement | Community", objective: "OUTCOME_ENGAGEMENT", cbo: 2500, created: 75, q: 1,
      adsets: [{ name: "Followers lookalike", goal: "POST_ENGAGEMENT", targeting: IN(18, 35), ads: [
        { name: "#DayOnesDaily – UGC", format: "video", q: 1, title: "#DayOnesDaily", body: "Tag us to get featured." },
      ] }],
    },
    {
      account: "act_1090000001", name: "Test | Do not run", objective: "OUTCOME_TRAFFIC", created: 50, status: "PAUSED", pausedDaysAgo: 49,
      adsets: [{ name: "Test ad set", budget: 500, targeting: IN(18, 65), ads: [{ name: "Test ad", format: "image", title: "Test", body: "Test" }] }],
    },
  ];

  const minor = (acc: string) => metaMinorFactor(w.meta.accounts.find((a) => a.id === acc)!.currency);
  for (const c of camps) {
    const cid = nextId(w, "1202100000");
    const status = c.status ?? "ACTIVE";
    const inactive: InactiveRange[] = c.pausedDaysAgo ? [{ from: d(c.pausedDaysAgo - 1), to: null }] : [];
    w.meta.campaigns.push({
      id: cid,
      accountId: c.account,
      name: c.name,
      objective: c.objective,
      status,
      buying_type: "AUCTION",
      bid_strategy: c.cbo ? c.bid ?? "LOWEST_COST_WITHOUT_CAP" : null,
      daily_budget: c.cbo ? c.cbo * minor(c.account) : null,
      lifetime_budget: null,
      special_ad_categories: [],
      start_time: iso(c.created),
      stop_time: null,
      created_time: iso(c.created),
      updated_time: iso(Math.max(1, (c.pausedDaysAgo ?? 3))),
      createdDate: d(c.created),
      inactive,
      perf: { q: c.q ?? 1, w: 1, cvrTrend: c.cvrTrend, spendTrend: c.spendTrend },
    });
    for (const s of c.adsets) {
      const sid = nextId(w, "1202200000");
      w.meta.adsets.push({
        id: sid,
        accountId: c.account,
        campaignId: cid,
        name: s.name,
        status: s.status ?? "ACTIVE",
        daily_budget: c.cbo ? null : (s.budget ?? 1000) * minor(c.account),
        lifetime_budget: null,
        bid_strategy: c.cbo ? null : "LOWEST_COST_WITHOUT_CAP",
        bid_amount: null,
        billing_event: "IMPRESSIONS",
        optimization_goal: s.goal ?? (c.objective === "OUTCOME_SALES" ? "OFFSITE_CONVERSIONS" : c.objective === "OUTCOME_TRAFFIC" ? "LINK_CLICKS" : "REACH"),
        destination_type: c.objective === "OUTCOME_SALES" || c.objective === "OUTCOME_TRAFFIC" ? "WEBSITE" : null,
        targeting: { ...s.targeting, targeting_automation: { advantage_audience: 1 } },
        promoted_object: c.objective === "OUTCOME_SALES" ? { pixel_id: `${c.account.slice(4)}77`, custom_event_type: "PURCHASE" } : null,
        start_time: iso(c.created),
        end_time: null,
        created_time: iso(c.created),
        updated_time: iso(3),
        createdDate: d(c.created),
        inactive: s.pausedDaysAgo ? [{ from: d(s.pausedDaysAgo - 1), to: null }] : [],
        perf: { q: s.q ?? 1, w: s.w ?? 1 },
      });
      for (const a of s.ads) {
        const crId = nextId(w, "1202400000");
        const link = landing[c.account]!;
        const imageHash = a.format !== "video" ? `sbx${crId}` : null;
        const videoId = a.format === "video" ? nextId(w, "1202500000") : null;
        const page = pageFor(c.account);
        const storySpec: Record<string, unknown> =
          a.format === "video"
            ? { page_id: page, video_data: { video_id: videoId, message: a.body, title: a.title, image_url: sandboxMediaUrl(appUrl, `creative-${crId}`), call_to_action: { type: "SHOP_NOW", value: { link } } } }
            : a.format === "carousel"
              ? {
                  page_id: page,
                  link_data: {
                    link,
                    message: a.body,
                    child_attachments: [1, 2, 3].map((i) => ({ link, name: `${a.title} ${i}`, image_hash: `${imageHash}-${i}`, call_to_action: { type: "SHOP_NOW" } })),
                  },
                }
              : { page_id: page, link_data: { link, message: a.body, name: a.title, image_hash: imageHash, call_to_action: { type: "SHOP_NOW" } } };
        w.meta.creatives.push({
          id: crId,
          accountId: c.account,
          name: `${a.name} – creative`,
          format: a.format,
          title: a.title,
          body: a.body,
          link_url: link,
          call_to_action_type: "SHOP_NOW",
          image_hash: imageHash,
          video_id: videoId,
          object_story_spec: storySpec,
          url_tags: "utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}",
          created_time: iso(c.created),
        });
        if (imageHash) w.meta.images[imageHash] = { hash: imageHash, name: `${a.name}.jpg`, accountId: c.account };
        if (videoId) w.meta.videos[videoId] = { id: videoId, title: a.name, accountId: c.account };
        w.meta.ads.push({
          id: nextId(w, "1202300000"),
          accountId: c.account,
          campaignId: cid,
          adsetId: sid,
          creativeId: crId,
          name: a.name,
          status: "ACTIVE",
          review: a.review ?? "APPROVED",
          created_time: iso(c.created),
          updated_time: iso(3),
          createdDate: d(c.created),
          inactive: [],
          perf: { q: a.q ?? 1, w: a.w ?? 1 },
        });
      }
    }
  }
  const auds: [string, string, string, number, number, number | null][] = [
    ["act_1010000001", "Website visitors 30d", "WEBSITE", 180000, 220000, 30],
    ["act_1010000001", "Add to cart 14d", "WEBSITE", 21000, 26000, 14],
    ["act_1010000001", "LAL 1% Purchasers", "LOOKALIKE", 4200000, 4900000, null],
    ["act_1020000001", "Engaged shoppers 30d", "WEBSITE", 35000, 42000, 30],
    ["act_1020000001", "Customer list – repeat buyers", "CUSTOM", 8000, 9500, null],
    ["act_1030000001", "ATC 7d", "WEBSITE", 9000, 11000, 7],
  ];
  for (const [acc, name, subtype, lower, upper, ret] of auds) {
    w.meta.audiences.push({ id: nextId(w, "2380000000"), accountId: acc, name, subtype, description: `${name} (sandbox)`, lower, upper, retention_days: ret });
  }

  // ---------------- Google structure ----------------
  type KwSpec = [string, string, number?]; // text, match, quality score
  type AgSpec = { name: string; w?: number; q?: number; cpc?: number; keywords?: KwSpec[]; ads?: number; status?: string; pausedDaysAgo?: number; type?: string };
  type GCampSpec = {
    customer: string;
    name: string;
    channel: string;
    bidding: string;
    budget: number;
    created: number;
    tcpa?: number;
    troas?: number;
    status?: string;
    pausedDaysAgo?: number;
    q?: number;
    cvrTrend?: Perf["cvrTrend"];
    spendTrend?: Perf["spendTrend"];
    adGroups?: AgSpec[];
    assetGroups?: { name: string; w?: number; q?: number; headlines: string[]; descriptions: string[]; finalUrl: string }[];
    negatives?: [string, string][];
    location: string;
  };
  const gc: GCampSpec[] = [
    {
      customer: "2010000001", name: "BC – Search – Brand", channel: "SEARCH", bidding: "MANUAL_CPC", budget: 3000, created: 400, q: 1.6, location: "2356",
      adGroups: [
        { name: "Brand – Core", w: 1.5, cpc: 6, keywords: [["balloon clothing", "EXACT", 10], ["balloon clothing online", "PHRASE", 9], ["balloon clothes", "EXACT", 9], ["balloon t shirts", "PHRASE", 8]] },
        { name: "Brand + Product", cpc: 8, keywords: [["balloon oversized t shirt", "PHRASE", 8], ["balloon co ord set", "PHRASE", 7], ["balloon clothing shorts", "BROAD", 7]] },
      ],
      negatives: [["balloon decoration", "PHRASE"], ["helium", "BROAD"], ["party balloons", "PHRASE"]],
    },
    {
      customer: "2010000001", name: "BC – Search – Generic Tees", channel: "SEARCH", bidding: "TARGET_CPA", tcpa: 450, budget: 8000, created: 220, q: 0.85, location: "2356", cvrTrend: { days: 6, factor: 0.55 },
      adGroups: [
        { name: "Oversized T-Shirts", w: 1.4, keywords: [["oversized t shirts for men", "PHRASE", 6], ["oversized tshirt", "BROAD", 5], ["drop shoulder t shirt", "PHRASE", 6], ["baggy t shirts", "BROAD", 4]] },
        { name: "Graphic Tees", keywords: [["graphic t shirts", "PHRASE", 6], ["printed t shirts online", "BROAD", 5], ["anime t shirts", "PHRASE", 4]] },
        { name: "Co-ord Sets", w: 0.8, keywords: [["co ord sets for women", "PHRASE", 7], ["matching sets", "BROAD", 3]] },
      ],
      negatives: [["free", "BROAD"], ["wholesale", "PHRASE"]],
    },
    { customer: "2010000001", name: "BC – Shopping – All Products", channel: "SHOPPING", bidding: "MANUAL_CPC", budget: 10000, created: 300, q: 1.05, location: "2356", adGroups: [{ name: "All products", type: "SHOPPING_PRODUCT_ADS" }] },
    {
      customer: "2010000001", name: "BC – PMax – Bestsellers", channel: "PERFORMANCE_MAX", bidding: "MAXIMIZE_CONVERSION_VALUE", troas: 4, budget: 15000, created: 150, q: 1.1, location: "2356",
      assetGroups: [
        { name: "Bestsellers – All", w: 1.3, headlines: ["Balloon Clothing", "Oversized Tees From ₹599", "Free Shipping Over ₹999"], descriptions: ["Comfort-first streetwear made in India.", "Easy 15-day returns on every order."], finalUrl: "https://balloonclothing.example/bestsellers" },
        { name: "Summer Collection", headlines: ["The Summer Drop", "Breathable Cotton Styles", "New Colours Weekly"], descriptions: ["Light, breathable summer essentials.", "Shop the new season today."], finalUrl: "https://balloonclothing.example/summer" },
      ],
    },
    {
      customer: "2020000001", name: "WL – Search – Leather Jackets", channel: "SEARCH", bidding: "TARGET_CPA", tcpa: 45, budget: 400, created: 260, q: 1.05, location: "2840",
      adGroups: [
        { name: "Leather Jackets – Men", w: 1.3, keywords: [["mens leather jacket", "PHRASE", 7], ["leather biker jacket", "PHRASE", 7], ["real leather jacket men", "BROAD", 6]] },
        { name: "Leather Jackets – Women", keywords: [["womens leather jacket", "PHRASE", 7], ["leather moto jacket women", "PHRASE", 6]] },
      ],
      negatives: [["faux", "BROAD"], ["cheap", "BROAD"]],
    },
    { customer: "2020000001", name: "WL – Search – Brand", channel: "SEARCH", bidding: "MANUAL_CPC", budget: 60, created: 500, q: 1.7, location: "2840", adGroups: [{ name: "Brand", cpc: 0.6, keywords: [["wintage leather", "EXACT", 10], ["wintage jackets", "PHRASE", 9]] }] },
    {
      customer: "2020000001", name: "WL – PMax – Holiday", channel: "PERFORMANCE_MAX", bidding: "MAXIMIZE_CONVERSION_VALUE", budget: 500, created: 28, q: 0.95, location: "2840", spendTrend: { days: 2, factor: 1.6 },
      assetGroups: [{ name: "Holiday gifts", headlines: ["Leather Gifts That Last", "Wallets From $49", "Free Gift Wrapping"], descriptions: ["Hand-finished leather goods.", "Order by Dec 18 for Christmas."], finalUrl: "https://wintageleather.example/gifts" }],
    },
    { customer: "2020000001", name: "WL – Display – Remarketing", channel: "DISPLAY", bidding: "MAXIMIZE_CONVERSIONS", budget: 80, created: 200, status: "PAUSED", pausedDaysAgo: 18, location: "2840", adGroups: [{ name: "All visitors 30d", type: "DISPLAY_STANDARD" }] },
    {
      customer: "2030000001", name: "D1 – Search – Sneakers", channel: "SEARCH", bidding: "MAXIMIZE_CONVERSIONS", budget: 9000, created: 140, q: 0.95, location: "2356",
      adGroups: [
        { name: "Sneakers – Generic", w: 1.3, keywords: [["sneakers for men", "PHRASE", 5], ["white sneakers", "PHRASE", 6], ["comfortable sneakers", "BROAD", 6]] },
        { name: "Walking Shoes", keywords: [["walking shoes for women", "PHRASE", 7], ["all day comfort shoes", "BROAD", 5]] },
        { name: "Brand", w: 0.5, q: 1.6, keywords: [["dayones", "EXACT", 10], ["dayones sneakers", "PHRASE", 10]] },
      ],
    },
    {
      customer: "2030000001", name: "D1 – PMax – All Products", channel: "PERFORMANCE_MAX", bidding: "MAXIMIZE_CONVERSION_VALUE", troas: 3.5, budget: 12000, created: 100, q: 1, location: "2356",
      assetGroups: [{ name: "All products", headlines: ["DayOnes Sneakers", "Walk On Clouds", "30-Day Comfort Trial"], descriptions: ["All-day comfort sneakers made in India.", "Free exchanges on every pair."], finalUrl: "https://dayones.example/shop" }],
    },
    { customer: "2030000001", name: "D1 – Demand Gen – Lookbook", channel: "DEMAND_GEN", bidding: "MAXIMIZE_CONVERSIONS", budget: 4000, created: 40, q: 0.9, location: "2356", adGroups: [{ name: "Lookbook audiences", type: "DEMAND_GEN" }] },
    { customer: "2040000001", name: "Legacy – Search – Test", channel: "SEARCH", bidding: "MANUAL_CPC", budget: 500, created: 600, status: "PAUSED", pausedDaysAgo: 200, location: "2356", adGroups: [{ name: "Test", keywords: [["test keyword", "BROAD", 3]] }] },
  ];

  const urlFor: Record<string, string> = {
    "2010000001": "https://balloonclothing.example",
    "2020000001": "https://wintageleather.example",
    "2030000001": "https://dayones.example",
    "2040000001": "https://agency.example",
  };
  for (const c of gc) {
    const budgetId = nextId(w, "1100");
    w.google.budgets.push({ id: budgetId, customerId: c.customer, name: `${c.name} budget`, amountMicros: c.budget * 1_000_000, deliveryMethod: "STANDARD", explicitlyShared: false });
    const campId = nextId(w, "2100");
    const status = c.status ?? "ENABLED";
    w.google.campaigns.push({
      id: campId,
      customerId: c.customer,
      name: c.name,
      status,
      channel: c.channel,
      subType: null,
      bidding: c.bidding,
      targetCpaMicros: c.tcpa ? c.tcpa * 1_000_000 : null,
      targetRoas: c.troas ?? null,
      budgetId,
      startDate: d(c.created),
      endDate: null,
      networkSettings: c.channel === "SEARCH" ? { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false, targetPartnerSearchNetwork: false } : null,
      shoppingSetting: c.channel === "SHOPPING" || c.channel === "PERFORMANCE_MAX" ? { merchantId: c.customer === "2020000001" ? "5550002" : "5550001", feedLabel: c.customer === "2020000001" ? "US" : "IN", campaignPriority: 0, enableLocal: false } : null,
      createdDate: d(c.created),
      inactive: c.pausedDaysAgo ? [{ from: d(c.pausedDaysAgo - 1), to: null }] : [],
      perf: { q: c.q ?? 1, w: 1, cvrTrend: c.cvrTrend, spendTrend: c.spendTrend },
    });
    w.google.campaignCriteria.push({ id: nextId(w, "400"), customerId: c.customer, campaignId: campId, type: "LOCATION", negative: false, status: "ENABLED", location: `geoTargetConstants/${c.location}` });
    w.google.campaignCriteria.push({ id: nextId(w, "400"), customerId: c.customer, campaignId: campId, type: "LANGUAGE", negative: false, status: "ENABLED", language: "languageConstants/1000" });
    for (const [text, match] of c.negatives ?? []) {
      w.google.campaignCriteria.push({ id: nextId(w, "400"), customerId: c.customer, campaignId: campId, type: "KEYWORD", negative: true, status: "ENABLED", keyword: { text, matchType: match } });
    }
    for (const ag of c.adGroups ?? []) {
      const agId = nextId(w, "1310");
      w.google.adGroups.push({
        id: agId,
        customerId: c.customer,
        campaignId: campId,
        name: ag.name,
        status: ag.status ?? "ENABLED",
        type: ag.type ?? (c.channel === "SEARCH" ? "SEARCH_STANDARD" : c.channel === "DISPLAY" ? "DISPLAY_STANDARD" : c.channel === "SHOPPING" ? "SHOPPING_PRODUCT_ADS" : "UNSPECIFIED"),
        cpcBidMicros: ag.cpc ? ag.cpc * 1_000_000 : c.bidding === "MANUAL_CPC" ? 10_000_000 : null,
        createdDate: d(c.created),
        inactive: ag.pausedDaysAgo ? [{ from: d(ag.pausedDaysAgo - 1), to: null }] : [],
        perf: { q: ag.q ?? 1, w: ag.w ?? 1 },
      });
      const base = urlFor[c.customer]!;
      if (c.channel === "SEARCH") {
        const variants = ag.ads ?? 2;
        for (let i = 0; i < variants; i++) {
          w.google.ads.push({
            id: nextId(w, "690"),
            customerId: c.customer,
            adGroupId: agId,
            campaignId: campId,
            status: "ENABLED",
            type: "RESPONSIVE_SEARCH_AD",
            finalUrls: [`${base}/${ag.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`],
            headlines: [
              { text: ag.name.slice(0, 30), pinnedField: i === 0 ? "HEADLINE_1" : undefined },
              { text: "Free Shipping Available" },
              { text: "Easy 15-Day Returns" },
              { text: "New Styles Every Week" },
              { text: i === 0 ? "Shop The Bestsellers" : "Made For Everyday Comfort" },
            ].map((h) => (h.pinnedField ? h : { text: h.text })),
            descriptions: [{ text: "Comfort-first essentials made to last. Shop the latest drop today." }, { text: "Secure checkout, fast delivery and hassle-free returns." }],
            path1: "shop",
            path2: i === 0 ? "new" : "best",
            approval: "APPROVED",
            adStrength: i === 0 ? "GOOD" : "AVERAGE",
            createdDate: d(c.created),
            inactive: [],
            perf: { q: i === 0 ? 1.1 : 0.9, w: i === 0 ? 1.3 : 1 },
          });
        }
      } else {
        w.google.ads.push({
          id: nextId(w, "690"),
          customerId: c.customer,
          adGroupId: agId,
          campaignId: campId,
          status: "ENABLED",
          type: c.channel === "SHOPPING" ? "SHOPPING_PRODUCT_AD" : c.channel === "DISPLAY" ? "RESPONSIVE_DISPLAY_AD" : "DEMAND_GEN_MULTI_ASSET_AD",
          finalUrls: c.channel === "SHOPPING" ? [] : [base],
          headlines: c.channel === "SHOPPING" ? [] : [{ text: "Shop the collection" }, { text: "New season styles" }],
          descriptions: c.channel === "SHOPPING" ? [] : [{ text: "Discover comfort-first essentials." }],
          path1: null,
          path2: null,
          approval: "APPROVED",
          adStrength: "UNSPECIFIED",
          createdDate: d(c.created),
          inactive: [],
          perf: { q: 1, w: 1 },
        });
      }
      for (const [text, match, qs] of ag.keywords ?? []) {
        w.google.criteria.push({
          id: nextId(w, "3900"),
          customerId: c.customer,
          adGroupId: agId,
          campaignId: campId,
          text,
          matchType: match,
          negative: false,
          status: "ENABLED",
          cpcBidMicros: c.bidding === "MANUAL_CPC" ? (ag.cpc ?? 10) * 1_000_000 : null,
          qualityScore: qs ?? null,
          createdDate: d(c.created),
          inactive: [],
          perf: { q: (qs ?? 5) / 6, w: 0.6 + rnd(`${text}|w`) * 1.2 },
        });
      }
    }
    for (const ag of c.assetGroups ?? []) {
      const agId = nextId(w, "6500");
      w.google.assetGroups.push({
        id: agId,
        customerId: c.customer,
        campaignId: campId,
        name: ag.name,
        status: "ENABLED",
        finalUrls: [ag.finalUrl],
        path1: null,
        path2: null,
        adStrength: ag.headlines.length >= 3 ? "GOOD" : "POOR",
        createdDate: d(c.created),
        inactive: [],
        perf: { q: ag.q ?? 1, w: ag.w ?? 1 },
      });
      const link = (assetId: string, fieldType: string) => w.google.assetGroupAssets.push({ assetGroupId: agId, assetId, customerId: c.customer, fieldType, status: "ENABLED" });
      for (const h of ag.headlines) {
        const id = nextId(w, "7700");
        w.google.assets.push({ id, customerId: c.customer, name: null, type: "TEXT", text: h });
        link(id, "HEADLINE");
      }
      for (const h of ag.descriptions) {
        const id = nextId(w, "7700");
        w.google.assets.push({ id, customerId: c.customer, name: null, type: "TEXT", text: h });
        link(id, "DESCRIPTION");
      }
      const ln = nextId(w, "7700");
      w.google.assets.push({ id: ln, customerId: c.customer, name: null, type: "TEXT", text: `${ag.headlines[0]} – shop the full range online today` });
      link(ln, "LONG_HEADLINE");
      const bn = nextId(w, "7700");
      w.google.assets.push({ id: bn, customerId: c.customer, name: null, type: "TEXT", text: ag.headlines[0]!.slice(0, 25) });
      link(bn, "BUSINESS_NAME");
      for (const [field, wd, ht] of [["MARKETING_IMAGE", 1200, 628], ["SQUARE_MARKETING_IMAGE", 1200, 1200], ["LOGO", 512, 512]] as const) {
        const id = nextId(w, "7700");
        w.google.assets.push({ id, customerId: c.customer, name: `${ag.name} ${field.toLowerCase()}`, type: "IMAGE", imageUrl: sandboxMediaUrl(appUrl, `gasset-${id}`), width: wd, height: ht });
        link(id, field);
      }
    }
  }
  const lists: [string, string, string, number][] = [
    ["2010000001", "All visitors (30 days)", "RULE_BASED", 210000],
    ["2010000001", "Purchasers (180 days)", "RULE_BASED", 41000],
    ["2010000001", "Customer Match – Newsletter", "CRM_BASED", 18000],
    ["2020000001", "All visitors (30 days)", "RULE_BASED", 52000],
    ["2020000001", "Cart abandoners (14 days)", "RULE_BASED", 6100],
    ["2030000001", "All visitors (30 days)", "RULE_BASED", 98000],
  ];
  for (const [cid, name, type, size] of lists) {
    w.google.userLists.push({ id: nextId(w, "8800"), customerId: cid, name, type, membershipStatus: "OPEN", sizeForDisplay: size, sizeForSearch: Math.round(size * 0.7), description: `${name} (sandbox)` });
  }
  return w;
}
