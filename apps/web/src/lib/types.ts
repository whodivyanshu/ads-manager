/**
 * Response types derived from the core services the API returns (type-only import: nothing from
 * @adcontrol/core is bundled into the browser). Dates arrive as ISO strings over JSON.
 */
import type {
  accounts,
  analytics,
  assistant,
  auth,
  brands,
  connections,
  creatives,
  entities,
  fx,
  health,
  logs,
  metaManage,
  notifications,
  proposals,
  recommendations,
  reports,
  rules,
  settings,
  sync,
  automationEngine,
  changes,
  googleManage,
} from "@adcontrol/core";

export type Jsonify<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Jsonify<U>[]
    : T extends Map<unknown, unknown>
      ? Record<string, unknown>
      : T extends object
        ? { [K in keyof T]: Jsonify<T[K]> }
        : T;

type R<F extends (...args: never[]) => unknown> = Jsonify<Awaited<ReturnType<F>>>;

export type Me = { user: auth.SessionUser; csrfToken: string; expiresAt: string };
export type Overview = R<typeof analytics.getOverview>;
export type DimensionReport = R<typeof analytics.getDimensionReport>;
export type MetaBreakdown = R<typeof analytics.getMetaBreakdown> & { set: string; dimensions: string[] };
export type SearchTerms = R<typeof analytics.getSearchTerms>;
export type KeywordPerformance = R<typeof analytics.getKeywordPerformance>;
export type ImpressionShare = R<typeof analytics.getImpressionShare>;
export type CampaignList = R<typeof entities.listCampaigns>;
export type EntityRow = CampaignList["rows"][number];
export type CampaignDetail = R<typeof entities.getCampaignDetail>;
export type EntityRef = R<typeof entities.getEntityRef>;
export type KeywordRow = R<typeof entities.listGoogleKeywords>[number];
export type AssetGroupRow = R<typeof entities.listGoogleAssetGroups>[number];
export type ChangeResult = R<typeof changes.setEntityStatus>;
export type BudgetPreview = R<typeof changes.previewBudgetChange>;
export type BulkResult = R<typeof changes.bulkSetStatus>;
export type Recommendations = R<typeof recommendations.getRecommendations>;
export type Recommendation = Recommendations["items"][number];
export type Brand = R<typeof brands.listBrands>[number];
export type Account = R<typeof accounts.listAccounts>[number];
export type Connection = R<typeof connections.listConnections>[number];
export type Diagnostics = R<typeof connections.metaDiagnostics> & { connection: { id: string; platform: string; displayName: string; status: string } };
export type SyncJob = R<typeof sync.listSyncJobs>[number];
export type SyncLog = R<typeof sync.syncJobLogs>[number];
export type MediaList = R<typeof creatives.listMediaAssets>;
export type MediaAsset = MediaList["items"][number];
export type MediaDetail = R<typeof creatives.getMediaAsset>;
export type MetaAssets = R<typeof metaManage.accountAssets>;
export type MetaCreativeRow = R<typeof metaManage.listCreatives>[number];
export type Rule = R<typeof rules.listRules>[number];
export type RuleDetail = R<typeof rules.getRule>;
export type Execution = R<typeof rules.listExecutions>[number];
export type RuleRun = R<typeof automationEngine.evaluateRule>;
export type Proposal = R<typeof proposals.listProposals>[number];
export type AiStatus = R<typeof assistant.aiStatus>;
export type Conversation = R<typeof assistant.listConversations>[number];
export type ConversationDetail = R<typeof assistant.getConversation>;
export type ChatReply = R<typeof assistant.sendMessage>;
export type ReportResult = R<typeof reports.runReport>;
export type SavedReport = R<typeof reports.listSavedReports>[number];
export type AuditLogs = R<typeof logs.queryAuditLogs>;
export type ApiLogs = R<typeof logs.queryApiRequestLogs>;
export type NotificationList = R<typeof notifications.listNotifications>;
export type Notification = NotificationList["items"][number];
export type Settings = Jsonify<settings.AppSettingsShape>;
export type FxRate = R<typeof fx.listLatestRates>[number];
export type SystemStatus = R<typeof health.systemStatus>;
export type KeywordAddResult = R<typeof googleManage.addKeywords>;
export type ProviderInfo = { platform: "meta" | "google"; mode: "live" | "sandbox"; configured: boolean; missing: string[]; apiVersion: string };
export type User = { id: string; email: string; name: string; role: "owner" | "admin" | "analyst" | "viewer"; lastLoginAt: string | null; lockedUntil: string | null; createdAt: string };
