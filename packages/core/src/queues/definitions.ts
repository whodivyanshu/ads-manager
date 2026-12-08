import type { Platform } from "@adcontrol/shared";

export const QUEUE_NAMES = {
  metaSync: "meta-sync",
  googleSync: "google-sync",
  insightsSync: "insights-sync",
  reporting: "reporting",
  automation: "automation",
  notifications: "notifications",
  maintenance: "maintenance",
  deadLetter: "dead-letter",
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export type SyncJobType =
  | "initial"
  | "structure"
  | "creatives"
  | "insights_today"
  | "insights_yesterday"
  | "insights_recent"
  | "reconciliation"
  | "account_status"
  | "discovery";

export interface SyncJobPayload {
  syncJobId: string;
  platform: Platform;
  adAccountId?: string;
  connectionId?: string;
  jobType: SyncJobType;
  /** Optional explicit range for insights jobs. */
  from?: string;
  to?: string;
  trigger: "schedule" | "manual" | "connect" | "mutation";
}

export interface AutomationJobPayload {
  ruleId?: string; // omitted = evaluate all due rules
  trigger: "schedule" | "manual";
  userId?: string;
}

export interface ProposalExecutionPayload {
  proposalId: string;
  userId: string;
}

export interface NotificationJobPayload {
  notificationId: string;
}

export interface ReportingJobPayload {
  kind: "weekly_summary" | "saved_report" | "fx_rates";
  savedReportId?: string;
}

export interface MaintenancePayload {
  kind: "schedule_syncs" | "cleanup" | "token_health";
  scope?: SyncJobType;
}

export interface DeadLetterPayload {
  queue: string;
  jobName: string;
  jobId?: string;
  data: unknown;
  failedReason: string;
  attemptsMade: number;
}
