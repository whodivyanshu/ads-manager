import { index, jsonb, pgTable, text, uuid, integer } from "drizzle-orm/pg-core";
import { id, timestamps } from "./_common";
import { users } from "./auth";

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New conversation"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** Filters/context the conversation was started with (date range, brand, platform). */
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [index("ai_conversations_user_idx").on(t.userId, t.updatedAt)],
);

/**
 * Provider-neutral transcript. `content` holds the text; `toolCalls` / `toolResults` hold structured tool usage
 * so the conversation can be replayed to any provider.
 */
export const aiMessages = pgTable(
  "ai_messages",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant | tool
    content: text("content").notNull().default(""),
    toolCalls: jsonb("tool_calls").$type<unknown[]>(),
    toolResults: jsonb("tool_results").$type<unknown[]>(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    ...timestamps(),
  },
  (t) => [index("ai_messages_conversation_idx").on(t.conversationId, t.createdAt)],
);
