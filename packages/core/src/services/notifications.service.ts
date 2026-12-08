import { notifications } from "@adcontrol/database";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import type { AppContext } from "../context";
import { QUEUE_NAMES } from "../queues/definitions";
import { getSetting } from "./settings.service";

export interface NotifyInput {
  type: string;
  severity?: "info" | "success" | "warning" | "critical";
  title: string;
  body?: string;
  link?: string;
  data?: Record<string, unknown>;
  /** Suppress duplicates with the same key created within the window. */
  dedupeKey?: string;
  dedupeWindowMinutes?: number;
  userId?: string | null;
}

export async function notify(ctx: Pick<AppContext, "db" | "redis" | "queues" | "logger">, input: NotifyInput): Promise<string | null> {
  if (input.dedupeKey) {
    const since = new Date(Date.now() - (input.dedupeWindowMinutes ?? 360) * 60_000);
    const existing = await ctx.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.dedupeKey, input.dedupeKey), gte(notifications.createdAt, since)))
      .limit(1);
    if (existing.length > 0) return null;
  }
  const [row] = await ctx.db
    .insert(notifications)
    .values({
      userId: input.userId ?? null,
      type: input.type,
      severity: input.severity ?? "info",
      title: input.title.slice(0, 300),
      body: input.body?.slice(0, 4000) ?? null,
      link: input.link ?? null,
      data: input.data ?? null,
      dedupeKey: input.dedupeKey ?? null,
    })
    .returning({ id: notifications.id });
  if (!row) return null;
  try {
    const webhook = await getSetting(ctx, "notifications.webhookUrl");
    if (webhook) await ctx.queues.add(QUEUE_NAMES.notifications, "deliver", { notificationId: row.id });
  } catch (err) {
    ctx.logger.warn({ err }, "failed to enqueue notification delivery");
  }
  return row.id;
}

export async function listNotifications(ctx: Pick<AppContext, "db">, opts: { unreadOnly?: boolean; limit?: number }) {
  const where = opts.unreadOnly ? isNull(notifications.readAt) : undefined;
  const items = await ctx.db
    .select()
    .from(notifications)
    .where(where)
    .orderBy(desc(notifications.createdAt))
    .limit(opts.limit ?? 50);
  const [{ unread }] = (await ctx.db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(isNull(notifications.readAt))) as [{ unread: number }];
  return { items, unread };
}

export async function markNotificationsRead(ctx: Pick<AppContext, "db">, ids: string[] | "all") {
  if (ids === "all") {
    await ctx.db.update(notifications).set({ readAt: new Date() }).where(isNull(notifications.readAt));
    return;
  }
  for (const id of ids) await ctx.db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, id));
}

/** Delivers a notification to the configured webhook (Slack-compatible JSON payload). */
export async function deliverNotificationWebhook(ctx: Pick<AppContext, "db" | "redis" | "logger">, notificationId: string, fetchImpl: typeof fetch = fetch) {
  const webhook = await getSetting(ctx, "notifications.webhookUrl");
  if (!webhook) return { delivered: false, reason: "no webhook configured" };
  const [n] = await ctx.db.select().from(notifications).where(eq(notifications.id, notificationId)).limit(1);
  if (!n || n.deliveredAt) return { delivered: false, reason: "missing or already delivered" };
  const text = `*${n.title}*${n.body ? `\n${n.body}` : ""}`;
  const res = await fetchImpl(webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, severity: n.severity, type: n.type, link: n.link }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
  await ctx.db.update(notifications).set({ deliveredAt: new Date() }).where(eq(notifications.id, n.id));
  return { delivered: true };
}
