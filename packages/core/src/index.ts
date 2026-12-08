// Infrastructure
export * from "./config/env";
export * from "./context";
export * from "./errors";
export * from "./crypto";
export * from "./logging/logger";
export * from "./queues/definitions";
export * from "./queues/client";
export * from "./http/request-log";
export * from "./storage/object-storage";

// Provider integrations
export * as sandbox from "./integrations/sandbox";
export { buildMetaAuthorizeUrl, assertMetaAppConfigured, META_REQUIRED_PERMISSIONS, META_OPTIONAL_PERMISSIONS } from "./integrations/meta/meta.auth";
export { buildGoogleAuthorizeUrl, assertGoogleAppConfigured } from "./integrations/google/google.auth";
export { GaqlError, validateGaql, gaql } from "./integrations/google/google.gaql";
export { META_BREAKDOWN_SETS } from "./integrations/meta/meta.insights";

// Domain services (namespaced to keep names unambiguous)
export * as auth from "./services/auth.service";
export * as settings from "./services/settings.service";
export * as audit from "./services/audit.service";
export * as notifications from "./services/notifications.service";
export * as oauthState from "./services/oauth-state.service";
export * as connections from "./services/connections.service";
export * as fx from "./services/fx.service";
export * as scope from "./services/scope.service";
export * as brands from "./services/brands.service";
export * as accounts from "./services/accounts.service";
export * as sync from "./services/sync.service";
export * as analytics from "./services/analytics.service";
export * as entities from "./services/entities.service";
export * as safety from "./services/safety.service";
export * as changes from "./services/changes.service";
export * as creatives from "./services/creatives.service";
export * as metaManage from "./services/meta-manage.service";
export * as googleManage from "./services/google-manage.service";
export * as recommendations from "./services/recommendations.service";
export * as reports from "./services/reports.service";
export * as logs from "./services/logs.service";
export * as health from "./services/health.service";

// Automation
export * as rules from "./automation/rules.service";
export * as proposals from "./automation/proposals.service";
export * as automationEngine from "./automation/engine";

// AI
export * as assistant from "./ai/assistant.service";
export { aiProviderStatus, createAiProvider } from "./ai/providers";
export type { AiProviderId } from "./ai/providers";

export type { SettingKey, AppSettingsShape } from "./services/settings.service";
export type { EntityRow } from "./services/entities.service";
export type { Recommendation } from "./services/recommendations.service";
