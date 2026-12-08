import type {
  MetaAd,
  MetaAdAccount,
  MetaAdSet,
  MetaBusiness,
  MetaCampaign,
  MetaCreative,
  MetaCustomAudience,
  MetaPage,
  MetaPixel,
} from "@adcontrol/provider-types";
import type { MetaGraphClient } from "./meta.client";

export const META_FIELDS = {
  adAccount: "id,account_id,name,currency,timezone_name,timezone_offset_hours_utc,account_status,disable_reason,amount_spent,spend_cap,business{id,name}",
  business: "id,name,verification_status,created_time",
  campaign:
    "id,account_id,name,objective,status,configured_status,effective_status,buying_type,bid_strategy,daily_budget,lifetime_budget,budget_remaining,special_ad_categories,start_time,stop_time,created_time,updated_time,is_adset_budget_sharing_enabled,issues_info",
  adSet:
    "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,budget_remaining,bid_strategy,bid_amount,billing_event,optimization_goal,destination_type,targeting,promoted_object,start_time,end_time,created_time,updated_time,learning_stage_info",
  ad: "id,name,adset_id,campaign_id,status,effective_status,creative{id},tracking_specs,conversion_specs,ad_review_feedback,created_time,updated_time,preview_shareable_link",
  creative:
    "id,name,title,body,status,object_type,object_story_id,effective_object_story_id,object_story_spec,asset_feed_spec,image_hash,image_url,video_id,thumbnail_url,call_to_action_type,link_url,url_tags,instagram_permalink_url",
  audience:
    "id,name,subtype,description,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status,retention_days,time_updated",
} as const;

/** Include archived objects (default listing excludes them); deleted objects are never returned. */
const LISTABLE_STATUSES = [
  "ACTIVE",
  "PAUSED",
  "PENDING_REVIEW",
  "DISAPPROVED",
  "PREAPPROVED",
  "PENDING_BILLING_INFO",
  "CAMPAIGN_PAUSED",
  "ADSET_PAUSED",
  "IN_PROCESS",
  "WITH_ISSUES",
  "ARCHIVED",
];

export const normalizeActId = (id: string) => (id.startsWith("act_") ? id : `act_${id}`);

// ---------- discovery ----------
export function listMetaBusinesses(client: MetaGraphClient) {
  return client.getAll<MetaBusiness>("me/businesses", { fields: META_FIELDS.business, limit: 100 }, { operation: "businesses.list" });
}

export function listMetaAdAccounts(client: MetaGraphClient) {
  return client.getAll<MetaAdAccount>("me/adaccounts", { fields: META_FIELDS.adAccount, limit: 100 }, { operation: "adaccounts.list" });
}

export function getMetaAdAccount(client: MetaGraphClient, actId: string) {
  return client.get<MetaAdAccount>(normalizeActId(actId), { fields: META_FIELDS.adAccount }, "adaccount.get");
}

export function listMetaPages(client: MetaGraphClient) {
  return client.getAll<MetaPage>("me/accounts", { fields: "id,name,instagram_business_account{id,username}", limit: 100 }, { operation: "pages.list" });
}

export function listMetaPixels(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaPixel>(`${normalizeActId(actId)}/adspixels`, { fields: "id,name,last_fired_time", limit: 100 }, { operation: "pixels.list" });
}

// ---------- structure ----------
export function listMetaCampaigns(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaCampaign>(
    `${normalizeActId(actId)}/campaigns`,
    { fields: META_FIELDS.campaign, limit: 200, effective_status: LISTABLE_STATUSES },
    { operation: "campaigns.list" },
  );
}

export function listMetaAdSets(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaAdSet>(
    `${normalizeActId(actId)}/adsets`,
    { fields: META_FIELDS.adSet, limit: 200, effective_status: LISTABLE_STATUSES },
    { operation: "adsets.list" },
  );
}

export function listMetaAds(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaAd>(`${normalizeActId(actId)}/ads`, { fields: META_FIELDS.ad, limit: 200, effective_status: LISTABLE_STATUSES }, { operation: "ads.list" });
}

export function listMetaCreatives(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaCreative>(`${normalizeActId(actId)}/adcreatives`, { fields: META_FIELDS.creative, limit: 100 }, { operation: "creatives.list", maxPages: 50 });
}

export function listMetaCustomAudiences(client: MetaGraphClient, actId: string) {
  return client.getAll<MetaCustomAudience>(`${normalizeActId(actId)}/customaudiences`, { fields: META_FIELDS.audience, limit: 100 }, { operation: "audiences.list" });
}

export function getMetaCampaign(client: MetaGraphClient, id: string) {
  return client.get<MetaCampaign>(id, { fields: META_FIELDS.campaign }, "campaign.get");
}
export function getMetaAdSet(client: MetaGraphClient, id: string) {
  return client.get<MetaAdSet>(id, { fields: META_FIELDS.adSet }, "adset.get");
}
export function getMetaAd(client: MetaGraphClient, id: string) {
  return client.get<MetaAd>(id, { fields: META_FIELDS.ad }, "ad.get");
}
export function getMetaCreative(client: MetaGraphClient, id: string) {
  return client.get<MetaCreative>(id, { fields: META_FIELDS.creative }, "creative.get");
}

// ---------- mutations ----------
export function createMetaCampaign(client: MetaGraphClient, actId: string, params: Record<string, unknown>) {
  return client.post<{ id: string }>(`${normalizeActId(actId)}/campaigns`, params, "campaign.create");
}
export function createMetaAdSet(client: MetaGraphClient, actId: string, params: Record<string, unknown>) {
  return client.post<{ id: string }>(`${normalizeActId(actId)}/adsets`, params, "adset.create");
}
export function createMetaAd(client: MetaGraphClient, actId: string, params: Record<string, unknown>) {
  return client.post<{ id: string }>(`${normalizeActId(actId)}/ads`, params, "ad.create");
}
export function createMetaCreative(client: MetaGraphClient, actId: string, params: Record<string, unknown>) {
  return client.post<{ id: string }>(`${normalizeActId(actId)}/adcreatives`, params, "creative.create");
}

/** Updates any Meta object (campaign / ad set / ad) by id. Returns {success:true}. */
export function updateMetaObject(client: MetaGraphClient, id: string, params: Record<string, unknown>, operation = "object.update") {
  return client.post<{ success: boolean }>(id, params, operation);
}

export function deleteMetaObject(client: MetaGraphClient, id: string, operation = "object.delete") {
  return client.delete<{ success: boolean }>(id, {}, operation);
}

/** POST /{id}/copies – supported for campaigns, ad sets and ads. New copies are created PAUSED. */
export function copyMetaObject(client: MetaGraphClient, id: string, opts: { deepCopy?: boolean; renameSuffix?: string; adsetId?: string; campaignId?: string }) {
  const params: Record<string, unknown> = {
    status_option: "PAUSED",
    rename_options: { rename_strategy: "DEEP_RENAME", rename_suffix: opts.renameSuffix ?? " – Copy" },
  };
  if (opts.deepCopy !== undefined) params.deep_copy = opts.deepCopy;
  if (opts.adsetId) params.adset_id = opts.adsetId;
  if (opts.campaignId) params.campaign_id = opts.campaignId;
  return client.post<{ copied_campaign_id?: string; copied_adset_id?: string; copied_ad_id?: string; ad_object_ids?: unknown[] }>(`${id}/copies`, params, "object.copy");
}

export async function getMetaCreativePreview(client: MetaGraphClient, creativeId: string, adFormat = "MOBILE_FEED_STANDARD") {
  const res = await client.get<{ data: { body: string }[] }>(`${creativeId}/previews`, { ad_format: adFormat }, "creative.preview");
  return res.data?.[0]?.body ?? null;
}

// ---------- media ----------
export async function uploadMetaImage(client: MetaGraphClient, actId: string, bytes: Buffer, filename: string) {
  const res = await client.post<{ images: Record<string, { hash: string; url?: string }> }>(
    `${normalizeActId(actId)}/adimages`,
    { bytes: bytes.toString("base64"), name: filename },
    "image.upload",
  );
  const first = Object.values(res.images ?? {})[0];
  if (!first?.hash) throw new Error("Meta did not return an image hash");
  return first;
}

const CHUNK_THRESHOLD = 20 * 1024 * 1024;

/** Uploads a video; files above 20 MB use Meta's resumable (start/transfer/finish) upload protocol. */
export async function uploadMetaVideo(client: MetaGraphClient, actId: string, bytes: Buffer, filename: string, title?: string): Promise<{ id: string }> {
  const path = `${normalizeActId(actId)}/advideos`;
  if (bytes.length <= CHUNK_THRESHOLD) {
    const form = new FormData();
    form.set("source", new Blob([new Uint8Array(bytes)]), filename);
    if (title) form.set("title", title);
    return client.postMultipart<{ id: string }>(path, form, "video.upload");
  }
  const start = await client.post<{ upload_session_id: string; video_id: string; start_offset: string; end_offset: string }>(
    path,
    { upload_phase: "start", file_size: bytes.length },
    "video.upload.start",
  );
  let startOffset = Number(start.start_offset);
  let endOffset = Number(start.end_offset);
  let guard = 0;
  while (startOffset < endOffset && guard < 10_000) {
    const form = new FormData();
    form.set("upload_phase", "transfer");
    form.set("upload_session_id", start.upload_session_id);
    form.set("start_offset", String(startOffset));
    form.set("video_file_chunk", new Blob([new Uint8Array(bytes.subarray(startOffset, endOffset))]), filename);
    const next = await client.postMultipart<{ start_offset: string; end_offset: string }>(path, form, "video.upload.transfer");
    startOffset = Number(next.start_offset);
    endOffset = Number(next.end_offset);
    guard++;
  }
  await client.post(path, { upload_phase: "finish", upload_session_id: start.upload_session_id, title: title ?? filename }, "video.upload.finish");
  return { id: start.video_id };
}
