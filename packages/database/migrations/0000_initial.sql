CREATE TYPE "public"."actor_type" AS ENUM('user', 'automation', 'ai', 'system');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('active', 'expired', 'revoked', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."entity_level" AS ENUM('account', 'campaign', 'ad_set', 'ad_group', 'ad', 'keyword', 'asset_group');--> statement-breakpoint
CREATE TYPE "public"."platform" AS ENUM('meta', 'google');--> statement-breakpoint
CREATE TYPE "public"."sync_status" AS ENUM('never', 'queued', 'running', 'succeeded', 'partial', 'failed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('owner', 'admin', 'analyst', 'viewer');--> statement-breakpoint
CREATE TABLE "oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_hash" text NOT NULL,
	"platform" text NOT NULL,
	"user_id" uuid NOT NULL,
	"code_verifier" text,
	"redirect_after" text,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"csrf_token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'owner' NOT NULL,
	"last_login_at" timestamp with time zone,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_ad_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"color" text DEFAULT '#6366f1' NOT NULL,
	"website_url" text,
	"reporting_currency" text,
	"timezone" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "advertising_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"user_id" uuid,
	"display_name" text NOT NULL,
	"external_user_id" text,
	"status" "connection_status" DEFAULT 'active' NOT NULL,
	"auth_method" text DEFAULT 'oauth' NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_validated_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"google_email" text,
	"refresh_token_encrypted" text NOT NULL,
	"access_token_encrypted" text,
	"access_token_expires_at" timestamp with time zone,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"login_customer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"facebook_user_id" text,
	"access_token_encrypted" text NOT NULL,
	"token_type" text DEFAULT 'user' NOT NULL,
	"token_expires_at" timestamp with time zone,
	"data_access_expires_at" timestamp with time zone,
	"granted_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"declined_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"connection_id" uuid,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"timezone" text NOT NULL,
	"status" text,
	"meta_business_id" uuid,
	"google_manager_account_id" uuid,
	"login_customer_id" text,
	"is_test_account" boolean DEFAULT false NOT NULL,
	"is_managed" boolean DEFAULT false NOT NULL,
	"sync_status" "sync_status" DEFAULT 'never' NOT NULL,
	"sync_error" text,
	"last_structure_sync_at" timestamp with time zone,
	"last_insights_sync_at" timestamp with time zone,
	"raw" jsonb,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_manager_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid,
	"customer_id" text NOT NULL,
	"descriptive_name" text,
	"currency" text,
	"timezone" text,
	"is_test_account" boolean DEFAULT false NOT NULL,
	"raw" jsonb,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_businesses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"verification_status" text,
	"raw" jsonb,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_ad_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"campaign_external_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"effective_status" text,
	"daily_budget" bigint,
	"lifetime_budget" bigint,
	"budget_remaining" bigint,
	"bid_strategy" text,
	"bid_amount" bigint,
	"billing_event" text,
	"optimization_goal" text,
	"destination_type" text,
	"targeting" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"promoted_object" jsonb,
	"start_time" timestamp with time zone,
	"end_time" timestamp with time zone,
	"learning_stage" text,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meta_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"ad_set_id" uuid NOT NULL,
	"creative_id" uuid,
	"external_id" text NOT NULL,
	"ad_set_external_id" text NOT NULL,
	"campaign_external_id" text NOT NULL,
	"creative_external_id" text,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"effective_status" text,
	"tracking_specs" jsonb,
	"review_feedback" jsonb,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meta_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"subtype" text,
	"description" text,
	"approximate_count_lower" integer,
	"approximate_count_upper" integer,
	"delivery_status" text,
	"operation_status" text,
	"retention_days" integer,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meta_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"objective" text,
	"status" text NOT NULL,
	"effective_status" text,
	"buying_type" text,
	"bid_strategy" text,
	"daily_budget" bigint,
	"lifetime_budget" bigint,
	"budget_remaining" bigint,
	"special_ad_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"start_time" timestamp with time zone,
	"stop_time" timestamp with time zone,
	"provider_created_at" timestamp with time zone,
	"provider_updated_at" timestamp with time zone,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meta_creatives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text,
	"format" text DEFAULT 'unknown' NOT NULL,
	"title" text,
	"body" text,
	"call_to_action_type" text,
	"link_url" text,
	"image_hash" text,
	"image_url" text,
	"video_id" text,
	"thumbnail_url" text,
	"object_story_id" text,
	"object_story_spec" jsonb,
	"asset_feed_spec" jsonb,
	"url_tags" text,
	"media_asset_id" uuid,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_ad_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"campaign_external_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"type" text,
	"primary_status" text,
	"primary_status_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cpc_bid_micros" bigint,
	"cpm_bid_micros" bigint,
	"target_cpa_micros" bigint,
	"target_roas" double precision,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"ad_group_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"ad_group_external_id" text NOT NULL,
	"name" text,
	"ad_type" text,
	"status" text NOT NULL,
	"primary_status" text,
	"primary_status_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approval_status" text,
	"review_status" text,
	"policy_topics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ad_strength" text,
	"final_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"headlines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"descriptions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"path1" text,
	"path2" text,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_asset_group_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"asset_group_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"resource_name" text NOT NULL,
	"field_type" text NOT NULL,
	"status" text,
	"performance_label" text,
	"primary_status" text,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_asset_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"primary_status" text,
	"ad_strength" text,
	"final_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"path1" text,
	"path2" text,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"name" text,
	"type" text NOT NULL,
	"text_content" text,
	"image_url" text,
	"image_width" integer,
	"image_height" integer,
	"youtube_video_id" text,
	"media_asset_id" uuid,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"name" text NOT NULL,
	"type" text,
	"membership_status" text,
	"size_for_display" bigint,
	"size_for_search" bigint,
	"eligible_for_search" boolean,
	"eligible_for_display" boolean,
	"description" text,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_campaign_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"criterion_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"type" text NOT NULL,
	"negative" boolean DEFAULT false NOT NULL,
	"display_value" text,
	"bid_modifier" double precision,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"serving_status" text,
	"primary_status" text,
	"primary_status_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"advertising_channel_type" text NOT NULL,
	"advertising_channel_sub_type" text,
	"bidding_strategy_type" text,
	"portfolio_bidding_strategy" text,
	"target_cpa_micros" bigint,
	"target_roas" double precision,
	"budget_resource_name" text,
	"budget_amount_micros" bigint,
	"budget_delivery_method" text,
	"budget_explicitly_shared" boolean,
	"start_date" text,
	"end_date" text,
	"network_settings" jsonb,
	"shopping_setting" jsonb,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_keywords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"ad_group_id" uuid,
	"level" text NOT NULL,
	"criterion_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"text" text NOT NULL,
	"match_type" text NOT NULL,
	"negative" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"system_serving_status" text,
	"approval_status" text,
	"cpc_bid_micros" bigint,
	"effective_cpc_bid_micros" bigint,
	"quality_score" integer,
	"creative_quality" text,
	"post_click_quality" text,
	"search_predicted_ctr" text,
	"final_urls" jsonb,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "google_search_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"campaign_id" uuid,
	"ad_group_id" uuid,
	"campaign_external_id" text NOT NULL,
	"ad_group_external_id" text NOT NULL,
	"search_term" text NOT NULL,
	"status" text,
	"date" date NOT NULL,
	"currency" text NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"conversions" double precision DEFAULT 0 NOT NULL,
	"conversion_value" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversion_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"daily_insight_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"action_type" text NOT NULL,
	"action_name" text,
	"attribution_window" text DEFAULT 'default' NOT NULL,
	"count" numeric(20, 6) DEFAULT '0' NOT NULL,
	"value" numeric(20, 6),
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "currency_exchange_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base_currency" text NOT NULL,
	"quote_currency" text NOT NULL,
	"rate" numeric(24, 10) NOT NULL,
	"rate_date" date NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"level" "entity_level" NOT NULL,
	"entity_external_id" text NOT NULL,
	"campaign_external_id" text,
	"parent_external_id" text,
	"date" date NOT NULL,
	"currency" text NOT NULL,
	"breakdown_key" text DEFAULT '' NOT NULL,
	"breakdowns" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"attribution_setting" text DEFAULT '' NOT NULL,
	"spend" numeric(20, 6) DEFAULT '0' NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"reach" bigint,
	"frequency" double precision,
	"link_clicks" bigint,
	"landing_page_views" numeric(20, 6),
	"adds_to_cart" numeric(20, 6),
	"initiate_checkouts" numeric(20, 6),
	"conversions" numeric(20, 6) DEFAULT '0' NOT NULL,
	"conversion_value" numeric(20, 6) DEFAULT '0' NOT NULL,
	"all_conversions" numeric(20, 6),
	"all_conversions_value" numeric(20, 6),
	"video_views" bigint,
	"search_impression_share" double precision,
	"search_budget_lost_impression_share" double precision,
	"search_rank_lost_impression_share" double precision,
	"search_top_impression_share" double precision,
	"search_absolute_top_impression_share" double precision,
	"platform_metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"report_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_final" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hourly_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"level" "entity_level" NOT NULL,
	"entity_external_id" text NOT NULL,
	"date" date NOT NULL,
	"hour" integer NOT NULL,
	"currency" text NOT NULL,
	"spend" numeric(20, 6) DEFAULT '0' NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"conversions" numeric(20, 6) DEFAULT '0' NOT NULL,
	"conversion_value" numeric(20, 6) DEFAULT '0' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reporting_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid,
	"kind" text NOT NULL,
	"external_report_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result_summary" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_asset_platform_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"external_id" text,
	"external_url" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"raw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_asset_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"original_filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_seconds" double precision,
	"storage_key" text NOT NULL,
	"thumbnail_key" text,
	"sha256" text NOT NULL,
	"notes" text,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "action_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid,
	"level" "entity_level" NOT NULL,
	"entity_id" uuid,
	"entity_external_id" text,
	"entity_name" text,
	"change_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"previous_values" jsonb,
	"rationale" text,
	"ai_conversation_id" uuid,
	"automation_execution_id" uuid,
	"created_by" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"result" jsonb,
	"error" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_conditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"metric" text NOT NULL,
	"operator" text NOT NULL,
	"value" numeric(20, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid,
	"level" "entity_level" NOT NULL,
	"entity_id" uuid,
	"entity_external_id" text NOT NULL,
	"entity_name" text,
	"action" jsonb NOT NULL,
	"metrics_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"condition_results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"dedupe_key" text NOT NULL,
	"proposal_id" uuid,
	"executed_at" timestamp with time zone,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"mode" text DEFAULT 'suggest' NOT NULL,
	"platform" "platform",
	"brand_id" uuid,
	"ad_account_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"level" "entity_level" NOT NULL,
	"name_contains" text,
	"condition_logic" text DEFAULT 'and' NOT NULL,
	"action" jsonb NOT NULL,
	"lookback_preset" text DEFAULT 'last_7d' NOT NULL,
	"evaluation_interval_minutes" integer DEFAULT 60 NOT NULL,
	"min_spend" numeric(20, 6),
	"min_impressions" integer,
	"min_clicks" integer,
	"cooldown_minutes" integer DEFAULT 1440 NOT NULL,
	"max_actions_per_run" integer DEFAULT 10 NOT NULL,
	"last_evaluated_at" timestamp with time zone,
	"next_evaluation_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "api_request_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid,
	"connection_id" uuid,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"operation" text,
	"status_code" integer,
	"duration_ms" integer,
	"provider_request_id" text,
	"error_code" text,
	"error_message" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"actor_type" "actor_type" DEFAULT 'user' NOT NULL,
	"actor_label" text,
	"platform" "platform",
	"ad_account_id" uuid,
	"resource_type" text NOT NULL,
	"resource_id" uuid,
	"external_resource_id" text,
	"resource_name" text,
	"action" text NOT NULL,
	"previous_values" jsonb,
	"new_values" jsonb,
	"result" text NOT NULL,
	"error" text,
	"provider_request_id" text,
	"automation_execution_id" uuid,
	"proposal_id" uuid,
	"ip_address" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"type" text NOT NULL,
	"severity" text DEFAULT 'info' NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"data" jsonb,
	"dedupe_key" text,
	"read_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "platform" NOT NULL,
	"ad_account_id" uuid,
	"connection_id" uuid,
	"job_type" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"queue_job_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"trigger" text DEFAULT 'schedule' NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sync_job_id" uuid NOT NULL,
	"level" text DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"context" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_configurations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"saved_report_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"config" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_by" uuid,
	"schedule" text,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"title" text DEFAULT 'New conversation' NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"tool_calls" jsonb,
	"tool_results" jsonb,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_ad_accounts" ADD CONSTRAINT "brand_ad_accounts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_ad_accounts" ADD CONSTRAINT "brand_ad_accounts_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertising_connections" ADD CONSTRAINT "advertising_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_connections" ADD CONSTRAINT "google_connections_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_connections" ADD CONSTRAINT "meta_connections_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_meta_business_id_meta_businesses_id_fk" FOREIGN KEY ("meta_business_id") REFERENCES "public"."meta_businesses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_google_manager_account_id_google_manager_accounts_id_fk" FOREIGN KEY ("google_manager_account_id") REFERENCES "public"."google_manager_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_manager_accounts" ADD CONSTRAINT "google_manager_accounts_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_businesses" ADD CONSTRAINT "meta_businesses_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ad_sets" ADD CONSTRAINT "meta_ad_sets_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ad_sets" ADD CONSTRAINT "meta_ad_sets_campaign_id_meta_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."meta_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_campaign_id_meta_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."meta_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_ad_set_id_meta_ad_sets_id_fk" FOREIGN KEY ("ad_set_id") REFERENCES "public"."meta_ad_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_creative_id_meta_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."meta_creatives"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_audiences" ADD CONSTRAINT "meta_audiences_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_campaigns" ADD CONSTRAINT "meta_campaigns_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_creatives" ADD CONSTRAINT "meta_creatives_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_ad_groups" ADD CONSTRAINT "google_ad_groups_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_ad_groups" ADD CONSTRAINT "google_ad_groups_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_ads" ADD CONSTRAINT "google_ads_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_ads" ADD CONSTRAINT "google_ads_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_ads" ADD CONSTRAINT "google_ads_ad_group_id_google_ad_groups_id_fk" FOREIGN KEY ("ad_group_id") REFERENCES "public"."google_ad_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_asset_group_assets" ADD CONSTRAINT "google_asset_group_assets_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_asset_group_assets" ADD CONSTRAINT "google_asset_group_assets_asset_group_id_google_asset_groups_id_fk" FOREIGN KEY ("asset_group_id") REFERENCES "public"."google_asset_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_asset_group_assets" ADD CONSTRAINT "google_asset_group_assets_asset_id_google_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."google_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_asset_groups" ADD CONSTRAINT "google_asset_groups_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_asset_groups" ADD CONSTRAINT "google_asset_groups_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_assets" ADD CONSTRAINT "google_assets_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_audiences" ADD CONSTRAINT "google_audiences_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_campaign_criteria" ADD CONSTRAINT "google_campaign_criteria_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_campaign_criteria" ADD CONSTRAINT "google_campaign_criteria_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_campaigns" ADD CONSTRAINT "google_campaigns_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_keywords" ADD CONSTRAINT "google_keywords_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_keywords" ADD CONSTRAINT "google_keywords_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_keywords" ADD CONSTRAINT "google_keywords_ad_group_id_google_ad_groups_id_fk" FOREIGN KEY ("ad_group_id") REFERENCES "public"."google_ad_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_search_terms" ADD CONSTRAINT "google_search_terms_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_search_terms" ADD CONSTRAINT "google_search_terms_campaign_id_google_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."google_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_search_terms" ADD CONSTRAINT "google_search_terms_ad_group_id_google_ad_groups_id_fk" FOREIGN KEY ("ad_group_id") REFERENCES "public"."google_ad_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_metrics" ADD CONSTRAINT "conversion_metrics_daily_insight_id_daily_insights_id_fk" FOREIGN KEY ("daily_insight_id") REFERENCES "public"."daily_insights"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_insights" ADD CONSTRAINT "daily_insights_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_insights" ADD CONSTRAINT "hourly_insights_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reporting_jobs" ADD CONSTRAINT "reporting_jobs_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_platform_uploads" ADD CONSTRAINT "media_asset_platform_uploads_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_platform_uploads" ADD CONSTRAINT "media_asset_platform_uploads_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_proposals" ADD CONSTRAINT "action_proposals_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_proposals" ADD CONSTRAINT "action_proposals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_proposals" ADD CONSTRAINT "action_proposals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_conditions" ADD CONSTRAINT "automation_conditions_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_rule_id_automation_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."automation_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_connection_id_advertising_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."advertising_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_logs" ADD CONSTRAINT "sync_logs_sync_job_id_sync_jobs_id_fk" FOREIGN KEY ("sync_job_id") REFERENCES "public"."sync_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_configurations" ADD CONSTRAINT "report_configurations_saved_report_id_saved_reports_id_fk" FOREIGN KEY ("saved_report_id") REFERENCES "public"."saved_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_id_ai_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_states_hash_unique" ON "oauth_states" USING btree ("state_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_ad_accounts_account_unique" ON "brand_ad_accounts" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX "brand_ad_accounts_brand_idx" ON "brand_ad_accounts" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brands_slug_unique" ON "brands" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "advertising_connections_platform_external_unique" ON "advertising_connections" USING btree ("platform","external_user_id");--> statement-breakpoint
CREATE INDEX "advertising_connections_status_idx" ON "advertising_connections" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "google_connections_connection_unique" ON "google_connections" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_connections_connection_unique" ON "meta_connections" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ad_accounts_platform_external_unique" ON "ad_accounts" USING btree ("platform","external_id");--> statement-breakpoint
CREATE INDEX "ad_accounts_connection_idx" ON "ad_accounts" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "ad_accounts_managed_idx" ON "ad_accounts" USING btree ("is_managed");--> statement-breakpoint
CREATE UNIQUE INDEX "google_manager_accounts_customer_unique" ON "google_manager_accounts" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_businesses_external_unique" ON "meta_businesses" USING btree ("external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_ad_sets_external_unique" ON "meta_ad_sets" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "meta_ad_sets_campaign_idx" ON "meta_ad_sets" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "meta_ad_sets_account_idx" ON "meta_ad_sets" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_ads_external_unique" ON "meta_ads" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "meta_ads_ad_set_idx" ON "meta_ads" USING btree ("ad_set_id");--> statement-breakpoint
CREATE INDEX "meta_ads_campaign_idx" ON "meta_ads" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "meta_ads_account_idx" ON "meta_ads" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_audiences_external_unique" ON "meta_audiences" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "meta_audiences_account_idx" ON "meta_audiences" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_campaigns_external_unique" ON "meta_campaigns" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "meta_campaigns_account_idx" ON "meta_campaigns" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX "meta_campaigns_status_idx" ON "meta_campaigns" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_creatives_external_unique" ON "meta_creatives" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "meta_creatives_account_idx" ON "meta_creatives" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_ad_groups_resource_unique" ON "google_ad_groups" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_ad_groups_campaign_idx" ON "google_ad_groups" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "google_ad_groups_account_idx" ON "google_ad_groups" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_ads_resource_unique" ON "google_ads" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_ads_ad_group_idx" ON "google_ads" USING btree ("ad_group_id");--> statement-breakpoint
CREATE INDEX "google_ads_campaign_idx" ON "google_ads" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "google_ads_account_idx" ON "google_ads" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_asset_group_assets_resource_unique" ON "google_asset_group_assets" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_aga_group_idx" ON "google_asset_group_assets" USING btree ("asset_group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_asset_groups_resource_unique" ON "google_asset_groups" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_asset_groups_campaign_idx" ON "google_asset_groups" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_assets_resource_unique" ON "google_assets" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_assets_account_idx" ON "google_assets" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_audiences_resource_unique" ON "google_audiences" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_audiences_account_idx" ON "google_audiences" USING btree ("ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_campaign_criteria_resource_unique" ON "google_campaign_criteria" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_cc_campaign_idx" ON "google_campaign_criteria" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "google_campaigns_resource_unique" ON "google_campaigns" USING btree ("resource_name");--> statement-breakpoint
CREATE UNIQUE INDEX "google_campaigns_account_external_unique" ON "google_campaigns" USING btree ("ad_account_id","external_id");--> statement-breakpoint
CREATE INDEX "google_campaigns_account_idx" ON "google_campaigns" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX "google_campaigns_channel_idx" ON "google_campaigns" USING btree ("advertising_channel_type");--> statement-breakpoint
CREATE UNIQUE INDEX "google_keywords_resource_unique" ON "google_keywords" USING btree ("resource_name");--> statement-breakpoint
CREATE INDEX "google_keywords_ad_group_idx" ON "google_keywords" USING btree ("ad_group_id");--> statement-breakpoint
CREATE INDEX "google_keywords_campaign_idx" ON "google_keywords" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "google_keywords_account_idx" ON "google_keywords" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX "google_keywords_text_idx" ON "google_keywords" USING btree ("text");--> statement-breakpoint
CREATE UNIQUE INDEX "google_search_terms_unique" ON "google_search_terms" USING btree ("ad_account_id","ad_group_external_id","search_term","date");--> statement-breakpoint
CREATE INDEX "google_search_terms_date_idx" ON "google_search_terms" USING btree ("ad_account_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "conversion_metrics_unique" ON "conversion_metrics" USING btree ("daily_insight_id","action_type","attribution_window");--> statement-breakpoint
CREATE INDEX "conversion_metrics_action_idx" ON "conversion_metrics" USING btree ("action_type");--> statement-breakpoint
CREATE UNIQUE INDEX "currency_exchange_rates_unique" ON "currency_exchange_rates" USING btree ("base_currency","quote_currency","rate_date");--> statement-breakpoint
CREATE INDEX "currency_exchange_rates_pair_idx" ON "currency_exchange_rates" USING btree ("base_currency","quote_currency");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_insights_unique" ON "daily_insights" USING btree ("platform","ad_account_id","level","entity_external_id","date","breakdown_key","attribution_setting");--> statement-breakpoint
CREATE INDEX "daily_insights_account_date_idx" ON "daily_insights" USING btree ("ad_account_id","date");--> statement-breakpoint
CREATE INDEX "daily_insights_level_date_idx" ON "daily_insights" USING btree ("level","date");--> statement-breakpoint
CREATE INDEX "daily_insights_campaign_date_idx" ON "daily_insights" USING btree ("campaign_external_id","date");--> statement-breakpoint
CREATE INDEX "daily_insights_entity_idx" ON "daily_insights" USING btree ("entity_external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hourly_insights_unique" ON "hourly_insights" USING btree ("platform","ad_account_id","level","entity_external_id","date","hour");--> statement-breakpoint
CREATE INDEX "hourly_insights_account_date_idx" ON "hourly_insights" USING btree ("ad_account_id","date");--> statement-breakpoint
CREATE INDEX "reporting_jobs_account_idx" ON "reporting_jobs" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX "reporting_jobs_status_idx" ON "reporting_jobs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "media_asset_platform_uploads_unique" ON "media_asset_platform_uploads" USING btree ("media_asset_id","ad_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_asset_tags_unique" ON "media_asset_tags" USING btree ("media_asset_id","tag");--> statement-breakpoint
CREATE INDEX "media_asset_tags_tag_idx" ON "media_asset_tags" USING btree ("tag");--> statement-breakpoint
CREATE INDEX "media_assets_brand_idx" ON "media_assets" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "media_assets_sha_idx" ON "media_assets" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "media_assets_kind_idx" ON "media_assets" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "action_proposals_status_idx" ON "action_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "action_proposals_entity_idx" ON "action_proposals" USING btree ("entity_external_id");--> statement-breakpoint
CREATE INDEX "automation_conditions_rule_idx" ON "automation_conditions" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_executions_dedupe_unique" ON "automation_executions" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "automation_executions_rule_idx" ON "automation_executions" USING btree ("rule_id","created_at");--> statement-breakpoint
CREATE INDEX "automation_executions_status_idx" ON "automation_executions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "automation_rules_enabled_idx" ON "automation_rules" USING btree ("enabled","next_evaluation_at");--> statement-breakpoint
CREATE INDEX "api_request_logs_created_idx" ON "api_request_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "api_request_logs_platform_idx" ON "api_request_logs" USING btree ("platform","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_resource_idx" ON "audit_logs" USING btree ("resource_type","external_resource_id");--> statement-breakpoint
CREATE INDEX "audit_logs_account_idx" ON "audit_logs" USING btree ("ad_account_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("read_at","created_at");--> statement-breakpoint
CREATE INDEX "notifications_dedupe_idx" ON "notifications" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "sync_jobs_account_idx" ON "sync_jobs" USING btree ("ad_account_id","created_at");--> statement-breakpoint
CREATE INDEX "sync_jobs_status_idx" ON "sync_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sync_logs_job_idx" ON "sync_logs" USING btree ("sync_job_id");--> statement-breakpoint
CREATE INDEX "report_configurations_report_idx" ON "report_configurations" USING btree ("saved_report_id","version");--> statement-breakpoint
CREATE INDEX "saved_reports_created_by_idx" ON "saved_reports" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "ai_conversations_user_idx" ON "ai_conversations" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "ai_messages_conversation_idx" ON "ai_messages" USING btree ("conversation_id","created_at");