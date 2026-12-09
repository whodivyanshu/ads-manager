import {
  adAccounts,
  advertisingConnections,
  googleConnections,
  googleManagerAccounts,
  metaBusinesses,
  metaConnections,
} from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound, type Platform } from "@adcontrol/shared";
import { META_ACCOUNT_STATUS } from "@adcontrol/provider-types";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { AAD, decrypt, encrypt, needsReencryption } from "../crypto/encryption";
import { ProviderError } from "../errors";
import { GoogleAdsClient, normalizeCustomerId } from "../integrations/google/google.client";
import { exchangeGoogleCode, fetchGoogleUserInfo, refreshGoogleAccessToken, revokeGoogleToken } from "../integrations/google/google.auth";
import { GOOGLE_QUERIES } from "../integrations/google/google.queries";
import { MetaGraphClient } from "../integrations/meta/meta.client";
import {
  debugMetaToken,
  diagnosePermissions,
  exchangeForLongLivedMetaToken,
  exchangeMetaCode,
  fetchMetaMe,
  fetchMetaPermissions,
  META_OPTIONAL_PERMISSIONS,
  META_REQUIRED_PERMISSIONS,
} from "../integrations/meta/meta.auth";

/** Permissions AdControl actually uses; a declined permission outside this set (e.g. one a Login for Business
 *  configuration requests for another product) does not affect anything and is not surfaced as a warning. */
const META_USED_PERMISSIONS: readonly string[] = [...META_REQUIRED_PERMISSIONS, ...META_OPTIONAL_PERMISSIONS];
import { listMetaAdAccounts, listMetaBusinesses, listMetaPages } from "../integrations/meta/meta.resources";
import { recordAudit } from "./audit.service";
import { notify } from "./notifications.service";

type Ctx = AppContext;
export type AdAccountRow = typeof adAccounts.$inferSelect;

// ============================== Meta ==============================

export function metaClientFromToken(ctx: Ctx, token: string, meta: { connectionId?: string | null; adAccountId?: string | null } = {}) {
  return new MetaGraphClient({
    accessToken: token,
    appSecret: ctx.env.META_PROVIDER_MODE === "live" ? ctx.env.META_APP_SECRET : undefined,
    apiVersion: ctx.env.META_GRAPH_API_VERSION,
    fetch: ctx.fetchFor("meta"),
    requestLogger: ctx.requestLogger,
    connectionId: meta.connectionId,
    adAccountId: meta.adAccountId,
  });
}

async function metaTokenForConnection(ctx: Ctx, connectionId: string): Promise<string> {
  const [row] = await ctx.db.select().from(metaConnections).where(eq(metaConnections.connectionId, connectionId)).limit(1);
  if (!row) throw new ProviderError({ platform: "meta", kind: "auth", message: "Meta connection has no stored token — reconnect Meta" });
  return decrypt(ctx.keyring, row.accessTokenEncrypted, AAD.metaAccessToken);
}

export async function getMetaClient(ctx: Ctx, connectionId: string, adAccountId?: string | null) {
  const [conn] = await ctx.db.select().from(advertisingConnections).where(eq(advertisingConnections.id, connectionId)).limit(1);
  if (!conn || conn.platform !== "meta") throw notFound("Meta connection");
  if (conn.status === "disconnected") throw new ProviderError({ platform: "meta", kind: "auth", message: "Meta connection is disconnected" });
  return metaClientFromToken(ctx, await metaTokenForConnection(ctx, connectionId), { connectionId, adAccountId });
}

async function upsertConnection(ctx: Ctx, values: { platform: Platform; userId: string; displayName: string; externalUserId: string; authMethod: string; scopes: string[] }) {
  const [row] = await ctx.db
    .insert(advertisingConnections)
    .values({ ...values, status: "active", lastValidatedAt: new Date(), lastError: null })
    .onConflictDoUpdate({
      target: [advertisingConnections.platform, advertisingConnections.externalUserId],
      set: { displayName: values.displayName, status: "active", scopes: values.scopes, authMethod: values.authMethod, lastValidatedAt: new Date(), lastError: null, userId: values.userId },
    })
    .returning();
  return row!;
}

async function storeMetaToken(ctx: Ctx, connectionId: string, token: string, info: { fbUserId?: string; tokenType: string; expiresAt: Date | null; dataAccessExpiresAt: Date | null; granted: string[]; declined: string[] }) {
  const enc = encrypt(ctx.keyring, token, AAD.metaAccessToken);
  await ctx.db
    .insert(metaConnections)
    .values({
      connectionId,
      facebookUserId: info.fbUserId ?? null,
      accessTokenEncrypted: enc,
      tokenType: info.tokenType,
      tokenExpiresAt: info.expiresAt,
      dataAccessExpiresAt: info.dataAccessExpiresAt,
      grantedPermissions: info.granted,
      declinedPermissions: info.declined,
    })
    .onConflictDoUpdate({
      target: metaConnections.connectionId,
      set: {
        accessTokenEncrypted: enc,
        facebookUserId: info.fbUserId ?? null,
        tokenType: info.tokenType,
        tokenExpiresAt: info.expiresAt,
        dataAccessExpiresAt: info.dataAccessExpiresAt,
        grantedPermissions: info.granted,
        declinedPermissions: info.declined,
        updatedAt: new Date(),
      },
    });
}

async function finalizeMetaToken(ctx: Ctx, userId: string, token: string, authMethod: "oauth" | "system_user_token", displayNameOverride?: string) {
  const client = metaClientFromToken(ctx, token);
  const [me, perms, debug] = await Promise.all([
    fetchMetaMe(client),
    fetchMetaPermissions(client).catch(() => []),
    ctx.env.META_PROVIDER_MODE === "sandbox" || (ctx.env.META_APP_ID && ctx.env.META_APP_SECRET) ? debugMetaToken(ctx.env, ctx.fetchFor("meta"), token).catch(() => null) : Promise.resolve(null),
  ]);
  if (debug && !debug.is_valid) throw new ProviderError({ platform: "meta", kind: "auth", message: debug.error?.message ?? "Meta token is not valid" });
  const diag = diagnosePermissions(perms);
  const connection = await upsertConnection(ctx, {
    platform: "meta",
    userId,
    displayName: displayNameOverride ?? me.name,
    externalUserId: me.id,
    authMethod,
    scopes: diag.granted,
  });
  await storeMetaToken(ctx, connection.id, token, {
    fbUserId: me.id,
    tokenType: debug?.type ?? (authMethod === "system_user_token" ? "SYSTEM_USER" : "USER"),
    expiresAt: debug?.expires_at ? new Date(debug.expires_at * 1000) : null,
    dataAccessExpiresAt: debug?.data_access_expires_at ? new Date(debug.data_access_expires_at * 1000) : null,
    granted: diag.granted,
    declined: diag.declined,
  });
  return { connection, permissions: diag };
}

export async function completeMetaOAuth(ctx: Ctx, userId: string, code: string, actor: Actor) {
  const short = await exchangeMetaCode(ctx.env, ctx.fetchFor("meta"), code);
  const long = await exchangeForLongLivedMetaToken(ctx.env, ctx.fetchFor("meta"), short.access_token).catch(() => short);
  const { connection, permissions } = await finalizeMetaToken(ctx, userId, long.access_token, "oauth");
  const discovered = await discoverMetaAccounts(ctx, connection.id);
  await recordAudit(ctx, actor, { platform: "meta", resourceType: "connection", resourceId: connection.id, resourceName: connection.displayName, action: "connect", result: "success", newValues: { scopes: permissions.granted, accounts: discovered.accounts } });
  return { connection, permissions, discovered };
}

export async function connectMetaSystemUserToken(ctx: Ctx, userId: string, token: string, displayName: string | undefined, actor: Actor) {
  const { connection, permissions } = await finalizeMetaToken(ctx, userId, token.trim(), "system_user_token", displayName);
  const discovered = await discoverMetaAccounts(ctx, connection.id);
  await recordAudit(ctx, actor, { platform: "meta", resourceType: "connection", resourceId: connection.id, resourceName: connection.displayName, action: "connect_system_user", result: "success", newValues: { scopes: permissions.granted, accounts: discovered.accounts } });
  return { connection, permissions, discovered };
}

/** Discovers Business Portfolios and ad accounts reachable with a Meta connection (new accounts start unmanaged). */
export async function discoverMetaAccounts(ctx: Ctx, connectionId: string) {
  const client = await getMetaClient(ctx, connectionId);
  const businesses = await listMetaBusinesses(client).catch((e) => {
    ctx.logger.warn({ err: e instanceof Error ? e.message : e }, "could not list Meta businesses (business_management permission?)");
    return [];
  });
  const bizMap = new Map<string, string>();
  for (const b of businesses) {
    const [row] = await ctx.db
      .insert(metaBusinesses)
      .values({ connectionId, externalId: b.id, name: b.name, verificationStatus: b.verification_status ?? null, raw: b as unknown as Record<string, unknown>, lastSyncedAt: new Date() })
      .onConflictDoUpdate({ target: metaBusinesses.externalId, set: { name: b.name, verificationStatus: b.verification_status ?? null, connectionId, raw: b as unknown as Record<string, unknown>, lastSyncedAt: new Date() } })
      .returning({ id: metaBusinesses.id });
    bizMap.set(b.id, row!.id);
  }
  const accounts = await listMetaAdAccounts(client);
  for (const a of accounts) {
    let businessId: string | null = null;
    if (a.business?.id) {
      businessId = bizMap.get(a.business.id) ?? null;
      if (!businessId) {
        const [row] = await ctx.db
          .insert(metaBusinesses)
          .values({ connectionId, externalId: a.business.id, name: a.business.name, lastSyncedAt: new Date() })
          .onConflictDoUpdate({ target: metaBusinesses.externalId, set: { name: a.business.name } })
          .returning({ id: metaBusinesses.id });
        businessId = row!.id;
        bizMap.set(a.business.id, businessId);
      }
    }
    await ctx.db
      .insert(adAccounts)
      .values({
        platform: "meta",
        connectionId,
        externalId: a.id,
        name: a.name,
        currency: a.currency,
        timezone: a.timezone_name,
        status: META_ACCOUNT_STATUS[a.account_status] ?? String(a.account_status),
        metaBusinessId: businessId,
        raw: a as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [adAccounts.platform, adAccounts.externalId],
        set: {
          connectionId,
          name: a.name,
          currency: a.currency,
          timezone: a.timezone_name,
          status: META_ACCOUNT_STATUS[a.account_status] ?? String(a.account_status),
          metaBusinessId: businessId,
          raw: a as unknown as Record<string, unknown>,
          deletedAt: null,
        },
      });
  }
  return { businesses: businesses.length, accounts: accounts.length };
}

// ============================== Google ==============================

const accessTokenMemo = new Map<string, { token: string; expiresAt: number }>();

async function googleAccessToken(ctx: Ctx, connectionId: string): Promise<string> {
  const memo = accessTokenMemo.get(connectionId);
  if (memo && memo.expiresAt - Date.now() > 5 * 60_000) return memo.token;
  const [row] = await ctx.db.select().from(googleConnections).where(eq(googleConnections.connectionId, connectionId)).limit(1);
  if (!row) throw new ProviderError({ platform: "google", kind: "auth", message: "Google connection has no stored credentials — reconnect Google" });
  if (row.accessTokenEncrypted && row.accessTokenExpiresAt && row.accessTokenExpiresAt.getTime() - Date.now() > 5 * 60_000) {
    const token = decrypt(ctx.keyring, row.accessTokenEncrypted, AAD.googleAccessToken);
    accessTokenMemo.set(connectionId, { token, expiresAt: row.accessTokenExpiresAt.getTime() });
    return token;
  }
  // Refresh (with a short distributed lock so concurrent workers don't stampede the token endpoint).
  const lockKey = `adcontrol:lock:google-refresh:${connectionId}`;
  const gotLock = await ctx.redis.set(lockKey, "1", "PX", 20_000, "NX").catch(() => "OK");
  if (!gotLock) {
    await new Promise((r) => setTimeout(r, 1500));
    return googleAccessToken(ctx, connectionId);
  }
  try {
    const refreshToken = decrypt(ctx.keyring, row.refreshTokenEncrypted, AAD.googleRefreshToken);
    const res = await refreshGoogleAccessToken(ctx.env, ctx.fetchFor("google"), refreshToken);
    const expiresAt = new Date(Date.now() + (res.expires_in ?? 3600) * 1000);
    await ctx.db
      .update(googleConnections)
      .set({ accessTokenEncrypted: encrypt(ctx.keyring, res.access_token, AAD.googleAccessToken), accessTokenExpiresAt: expiresAt, updatedAt: new Date() })
      .where(eq(googleConnections.id, row.id));
    accessTokenMemo.set(connectionId, { token: res.access_token, expiresAt: expiresAt.getTime() });
    return res.access_token;
  } catch (e) {
    if (e instanceof ProviderError && e.kind === "auth") await markConnectionFailed(ctx, connectionId, e);
    throw e;
  } finally {
    await ctx.redis.del(lockKey).catch(() => 0);
  }
}

export async function getGoogleClient(ctx: Ctx, connectionId: string, opts: { loginCustomerId?: string | null; adAccountId?: string | null } = {}) {
  const [conn] = await ctx.db.select().from(advertisingConnections).where(eq(advertisingConnections.id, connectionId)).limit(1);
  if (!conn || conn.platform !== "google") throw notFound("Google connection");
  if (conn.status === "disconnected") throw new ProviderError({ platform: "google", kind: "auth", message: "Google connection is disconnected" });
  return new GoogleAdsClient({
    apiVersion: ctx.env.GOOGLE_ADS_API_VERSION,
    developerToken: ctx.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? (ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox" ? "sandbox-developer-token" : null),
    getAccessToken: () => googleAccessToken(ctx, connectionId),
    loginCustomerId: opts.loginCustomerId ?? null,
    fetch: ctx.fetchFor("google"),
    requestLogger: ctx.requestLogger,
    connectionId,
    adAccountId: opts.adAccountId,
  });
}

export async function completeGoogleOAuth(ctx: Ctx, userId: string, code: string, codeVerifier: string, actor: Actor) {
  const tokens = await exchangeGoogleCode(ctx.env, ctx.fetchFor("google"), code, codeVerifier);
  if (!tokens.refresh_token) {
    throw new ProviderError({ platform: "google", kind: "auth", message: "Google did not return a refresh token. Remove AdControl's access in your Google Account permissions and connect again." });
  }
  const info = await fetchGoogleUserInfo(ctx.fetchFor("google"), tokens.access_token);
  const connection = await upsertConnection(ctx, {
    platform: "google",
    userId,
    displayName: info.email ?? info.name ?? `Google user ${info.sub}`,
    externalUserId: info.sub,
    authMethod: "oauth",
    scopes: (tokens.scope ?? "").split(" ").filter(Boolean),
  });
  const values = {
    googleEmail: info.email ?? null,
    refreshTokenEncrypted: encrypt(ctx.keyring, tokens.refresh_token, AAD.googleRefreshToken),
    accessTokenEncrypted: encrypt(ctx.keyring, tokens.access_token, AAD.googleAccessToken),
    accessTokenExpiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
    scopes: (tokens.scope ?? "").split(" ").filter(Boolean),
    loginCustomerId: ctx.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ?? null,
  };
  await ctx.db
    .insert(googleConnections)
    .values({ connectionId: connection.id, ...values })
    .onConflictDoUpdate({ target: googleConnections.connectionId, set: { ...values, updatedAt: new Date() } });
  accessTokenMemo.delete(connection.id);
  const discovered = await discoverGoogleAccounts(ctx, connection.id);
  await recordAudit(ctx, actor, { platform: "google", resourceType: "connection", resourceId: connection.id, resourceName: connection.displayName, action: "connect", result: "success", newValues: { accounts: discovered.accounts } });
  return { connection, discovered };
}

/**
 * Discovers accessible customers. Manager accounts are expanded one level (customer_client) and their
 * clients are recorded with login-customer-id = manager id, which the API requires for managed access.
 */
export async function discoverGoogleAccounts(ctx: Ctx, connectionId: string) {
  const base = await getGoogleClient(ctx, connectionId);
  const accessible = await base.listAccessibleCustomers();
  let accounts = 0;
  let managers = 0;
  const errors: string[] = [];
  for (const cid of accessible) {
    const client = base.withLoginCustomerId(cid);
    let customer;
    try {
      const rows = await client.search(cid, GOOGLE_QUERIES.customer(), { operation: "customer.get" });
      customer = rows[0]?.customer;
    } catch (e) {
      errors.push(`${cid}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (!customer) continue;
    if (customer.manager) {
      managers++;
      const [mgr] = await ctx.db
        .insert(googleManagerAccounts)
        .values({
          connectionId,
          customerId: cid,
          descriptiveName: customer.descriptiveName ?? null,
          currency: customer.currencyCode ?? null,
          timezone: customer.timeZone ?? null,
          isTestAccount: Boolean(customer.testAccount),
          raw: customer as unknown as Record<string, unknown>,
          lastSyncedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: googleManagerAccounts.customerId,
          set: { connectionId, descriptiveName: customer.descriptiveName ?? null, currency: customer.currencyCode ?? null, timezone: customer.timeZone ?? null, raw: customer as unknown as Record<string, unknown>, lastSyncedAt: new Date() },
        })
        .returning({ id: googleManagerAccounts.id });
      const clients = await client.search(cid, GOOGLE_QUERIES.customerClients(1), { operation: "customer_clients.list" });
      for (const r of clients) {
        const cc = r.customerClient!;
        if (cc.manager || cc.id === cid) continue;
        await upsertGoogleAccount(ctx, connectionId, {
          customerId: cc.id,
          name: cc.descriptiveName ?? `Customer ${cc.id}`,
          currency: cc.currencyCode ?? "USD",
          timezone: cc.timeZone ?? "UTC",
          status: cc.status ?? null,
          isTest: Boolean(cc.testAccount),
          managerId: mgr!.id,
          loginCustomerId: cid,
          raw: cc as unknown as Record<string, unknown>,
        });
        accounts++;
      }
    } else {
      await upsertGoogleAccount(ctx, connectionId, {
        customerId: cid,
        name: customer.descriptiveName ?? `Customer ${cid}`,
        currency: customer.currencyCode ?? "USD",
        timezone: customer.timeZone ?? "UTC",
        status: customer.status ?? null,
        isTest: Boolean(customer.testAccount),
        managerId: null,
        loginCustomerId: null,
        raw: customer as unknown as Record<string, unknown>,
      });
      accounts++;
    }
  }
  return { accessible: accessible.length, accounts, managers, errors };
}

async function upsertGoogleAccount(
  ctx: Ctx,
  connectionId: string,
  a: { customerId: string; name: string; currency: string; timezone: string; status: string | null; isTest: boolean; managerId: string | null; loginCustomerId: string | null; raw: Record<string, unknown> },
) {
  const existing = await ctx.db.select({ id: adAccounts.id, loginCustomerId: adAccounts.loginCustomerId, googleManagerAccountId: adAccounts.googleManagerAccountId }).from(adAccounts).where(and(eq(adAccounts.platform, "google"), eq(adAccounts.externalId, a.customerId))).limit(1);
  // Prefer a manager-based login path once known (direct access discovered later must not erase it).
  const loginCustomerId = a.loginCustomerId ?? existing[0]?.loginCustomerId ?? null;
  const managerId = a.managerId ?? existing[0]?.googleManagerAccountId ?? null;
  await ctx.db
    .insert(adAccounts)
    .values({
      platform: "google",
      connectionId,
      externalId: normalizeCustomerId(a.customerId),
      name: a.name,
      currency: a.currency,
      timezone: a.timezone,
      status: a.status,
      googleManagerAccountId: managerId,
      loginCustomerId,
      isTestAccount: a.isTest,
      raw: a.raw,
      lastSyncedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [adAccounts.platform, adAccounts.externalId],
      set: { connectionId, name: a.name, currency: a.currency, timezone: a.timezone, status: a.status, googleManagerAccountId: managerId, loginCustomerId, isTestAccount: a.isTest, raw: a.raw, deletedAt: null },
    });
}

// ============================== shared ==============================

export async function getAccountOrThrow(ctx: Pick<Ctx, "db">, adAccountId: string): Promise<AdAccountRow> {
  const [row] = await ctx.db.select().from(adAccounts).where(and(eq(adAccounts.id, adAccountId), isNull(adAccounts.deletedAt))).limit(1);
  if (!row) throw notFound("Ad account");
  return row;
}

export async function metaClientForAccount(ctx: Ctx, account: AdAccountRow) {
  if (account.platform !== "meta") throw new AppError(ERROR_CODES.VALIDATION, "Not a Meta account");
  if (!account.connectionId) throw new ProviderError({ platform: "meta", kind: "auth", message: `Account ${account.name} has no active connection` });
  return getMetaClient(ctx, account.connectionId, account.id);
}

export async function googleClientForAccount(ctx: Ctx, account: AdAccountRow) {
  if (account.platform !== "google") throw new AppError(ERROR_CODES.VALIDATION, "Not a Google Ads account");
  if (!account.connectionId) throw new ProviderError({ platform: "google", kind: "auth", message: `Account ${account.name} has no active connection` });
  const [conn] = await ctx.db.select({ loginCustomerId: googleConnections.loginCustomerId }).from(googleConnections).where(eq(googleConnections.connectionId, account.connectionId)).limit(1);
  return getGoogleClient(ctx, account.connectionId, { loginCustomerId: account.loginCustomerId ?? conn?.loginCustomerId ?? account.externalId, adAccountId: account.id });
}

/** Marks a connection as expired/revoked after an auth failure and notifies the user (once per day). */
export async function markConnectionFailed(ctx: Ctx, connectionId: string, error: ProviderError) {
  const status = /revoked|invalid_grant/i.test(error.message) ? "revoked" : "expired";
  const [conn] = await ctx.db
    .update(advertisingConnections)
    .set({ status, lastError: error.message.slice(0, 1000) })
    .where(eq(advertisingConnections.id, connectionId))
    .returning();
  if (conn) {
    await notify(ctx, {
      type: "connection.auth_failed",
      severity: "critical",
      title: `${conn.platform === "meta" ? "Meta" : "Google Ads"} connection needs to be reconnected`,
      body: `${conn.displayName}: ${error.message}`,
      link: "/connections",
      dedupeKey: `connection-auth:${connectionId}`,
      dedupeWindowMinutes: 24 * 60,
    });
  }
}

export async function listConnections(ctx: Pick<Ctx, "db">) {
  const conns = await ctx.db.select().from(advertisingConnections).orderBy(desc(advertisingConnections.createdAt));
  const metaRows = conns.length ? await ctx.db.select().from(metaConnections).where(inArray(metaConnections.connectionId, conns.map((c) => c.id))) : [];
  const googleRows = conns.length ? await ctx.db.select().from(googleConnections).where(inArray(googleConnections.connectionId, conns.map((c) => c.id))) : [];
  const accounts = await ctx.db.select({ id: adAccounts.id, connectionId: adAccounts.connectionId, isManaged: adAccounts.isManaged }).from(adAccounts).where(isNull(adAccounts.deletedAt));
  return conns.map((c) => {
    const m = metaRows.find((r) => r.connectionId === c.id);
    const g = googleRows.find((r) => r.connectionId === c.id);
    const acc = accounts.filter((a) => a.connectionId === c.id);
    return {
      id: c.id,
      platform: c.platform,
      displayName: c.displayName,
      status: c.status,
      authMethod: c.authMethod,
      scopes: c.scopes,
      lastValidatedAt: c.lastValidatedAt,
      lastError: c.lastError,
      createdAt: c.createdAt,
      tokenExpiresAt: m?.tokenExpiresAt ?? null,
      dataAccessExpiresAt: m?.dataAccessExpiresAt ?? null,
      grantedPermissions: m?.grantedPermissions ?? g?.scopes ?? [],
      declinedPermissions: ((m?.declinedPermissions as string[] | null) ?? []).filter((p) => META_USED_PERMISSIONS.includes(p)),
      googleEmail: g?.googleEmail ?? null,
      loginCustomerId: g?.loginCustomerId ?? null,
      accountCount: acc.length,
      managedAccountCount: acc.filter((a) => a.isManaged).length,
    };
  });
}

export async function disconnectConnection(ctx: Ctx, connectionId: string, actor: Actor) {
  const [conn] = await ctx.db.select().from(advertisingConnections).where(eq(advertisingConnections.id, connectionId)).limit(1);
  if (!conn) throw notFound("Connection");
  if (conn.platform === "google") {
    const [g] = await ctx.db.select().from(googleConnections).where(eq(googleConnections.connectionId, connectionId)).limit(1);
    if (g && ctx.env.GOOGLE_ADS_PROVIDER_MODE === "live") {
      await revokeGoogleToken(ctx.fetchFor("google"), decrypt(ctx.keyring, g.refreshTokenEncrypted, AAD.googleRefreshToken));
    }
    await ctx.db.delete(googleConnections).where(eq(googleConnections.connectionId, connectionId));
  } else {
    await ctx.db.delete(metaConnections).where(eq(metaConnections.connectionId, connectionId));
  }
  accessTokenMemo.delete(connectionId);
  await ctx.db.update(advertisingConnections).set({ status: "disconnected", lastError: null }).where(eq(advertisingConnections.id, connectionId));
  await ctx.db.update(adAccounts).set({ isManaged: false }).where(eq(adAccounts.connectionId, connectionId));
  await recordAudit(ctx, actor, { platform: conn.platform, resourceType: "connection", resourceId: connectionId, resourceName: conn.displayName, action: "disconnect", result: "success" });
}

// ============================== diagnostics ==============================

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail" | "info";
  detail: string;
}

export async function metaDiagnostics(ctx: Ctx, connectionId: string): Promise<{ checks: DiagnosticCheck[]; permissions?: ReturnType<typeof diagnosePermissions>; usage?: unknown }> {
  const checks: DiagnosticCheck[] = [];
  checks.push({ id: "mode", label: "Provider mode", status: ctx.env.META_PROVIDER_MODE === "sandbox" ? "warn" : "pass", detail: ctx.env.META_PROVIDER_MODE === "sandbox" ? "Sandbox (simulated data – not your real accounts)" : "Live Meta Marketing API" });
  checks.push({ id: "version", label: "Graph API version", status: "info", detail: ctx.env.META_GRAPH_API_VERSION });
  checks.push({
    id: "app",
    label: "App credentials",
    status: ctx.env.META_PROVIDER_MODE === "sandbox" || (ctx.env.META_APP_ID && ctx.env.META_APP_SECRET) ? "pass" : "fail",
    detail: ctx.env.META_APP_ID ? `App ID ${ctx.env.META_APP_ID}; appsecret_proof enabled` : "META_APP_ID / META_APP_SECRET not set",
  });
  let token: string;
  try {
    token = await metaTokenForConnection(ctx, connectionId);
    checks.push({ id: "token_stored", label: "Stored token", status: "pass", detail: "Encrypted token present (AES-256-GCM)" });
  } catch (e) {
    checks.push({ id: "token_stored", label: "Stored token", status: "fail", detail: e instanceof Error ? e.message : String(e) });
    return { checks };
  }
  try {
    const debug = await debugMetaToken(ctx.env, ctx.fetchFor("meta"), token);
    const exp = debug.expires_at ? new Date(debug.expires_at * 1000) : null;
    const daysLeft = exp ? Math.round((exp.getTime() - Date.now()) / 86_400_000) : null;
    checks.push({
      id: "token_valid",
      label: "Token validity",
      status: !debug.is_valid ? "fail" : daysLeft !== null && daysLeft < 7 ? "warn" : "pass",
      detail: !debug.is_valid ? debug.error?.message ?? "Invalid" : exp ? `Valid · expires ${exp.toISOString().slice(0, 10)} (${daysLeft} days)` : "Valid · does not expire (system user token)",
    });
  } catch (e) {
    checks.push({ id: "token_valid", label: "Token validity", status: "warn", detail: `Could not inspect token: ${e instanceof Error ? e.message : String(e)}` });
  }
  const client = metaClientFromToken(ctx, token, { connectionId });
  let permissions: ReturnType<typeof diagnosePermissions> | undefined;
  try {
    permissions = diagnosePermissions(await fetchMetaPermissions(client));
    checks.push({
      id: "permissions",
      label: "Required permissions",
      status: permissions.missingRequired.length ? "fail" : "pass",
      detail: permissions.missingRequired.length ? `Missing: ${permissions.missingRequired.join(", ")}` : `Granted: ${permissions.granted.join(", ")}`,
    });
    checks.push({
      id: "optional_permissions",
      label: "Optional permissions",
      status: permissions.missingOptional.length ? "info" : "pass",
      detail: permissions.missingOptional.length ? `Not granted (Page / Instagram identity features limited): ${permissions.missingOptional.join(", ")}` : "All optional permissions granted",
    });
  } catch (e) {
    checks.push({ id: "permissions", label: "Permissions", status: "fail", detail: e instanceof Error ? e.message : String(e) });
  }
  try {
    const pages = await listMetaPages(client);
    checks.push({ id: "pages", label: "Facebook Pages", status: pages.length ? "pass" : "warn", detail: pages.length ? `${pages.length} page(s) available for ad identity` : "No Pages accessible (needed to create new creatives)" });
  } catch (e) {
    checks.push({ id: "pages", label: "Facebook Pages", status: "warn", detail: `Cannot list Pages: ${e instanceof Error ? e.message : String(e)}` });
  }
  const accounts = await ctx.db.select().from(adAccounts).where(and(eq(adAccounts.connectionId, connectionId), eq(adAccounts.isManaged, true)));
  for (const acc of accounts.slice(0, 20)) {
    try {
      await client.get(acc.externalId, { fields: "id,name,account_status" }, "diagnostics.account");
      checks.push({ id: `account:${acc.id}`, label: `Account ${acc.name}`, status: acc.status === "ACTIVE" ? "pass" : "warn", detail: `${acc.externalId} · status ${acc.status ?? "unknown"}` });
    } catch (e) {
      checks.push({ id: `account:${acc.id}`, label: `Account ${acc.name}`, status: "fail", detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return { checks, permissions, usage: client.lastUsage };
}

export async function googleDiagnostics(ctx: Ctx, connectionId: string): Promise<{ checks: DiagnosticCheck[]; quota?: { requestsToday: number } }> {
  const checks: DiagnosticCheck[] = [];
  checks.push({ id: "mode", label: "Provider mode", status: ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox" ? "warn" : "pass", detail: ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox" ? "Sandbox (simulated data – not your real accounts)" : "Live Google Ads API" });
  checks.push({ id: "version", label: "Google Ads API version", status: "info", detail: ctx.env.GOOGLE_ADS_API_VERSION });
  checks.push({
    id: "developer_token",
    label: "Developer token",
    status: "info",
    detail: ctx.env.GOOGLE_ADS_DEVELOPER_TOKEN
      ? "Configured, but no longer used: Google ignores developer tokens since 2026-09-09"
      : "Not needed: the API access level (Test, Explorer, Basic, Standard) comes from the Cloud project that owns the OAuth client",
  });
  checks.push({
    id: "oauth_client",
    label: "OAuth client",
    status: ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox" || (ctx.env.GOOGLE_OAUTH_CLIENT_ID && ctx.env.GOOGLE_OAUTH_CLIENT_SECRET) ? "pass" : "fail",
    detail: ctx.env.GOOGLE_OAUTH_CLIENT_ID ? "Client ID configured" : "GOOGLE_OAUTH_CLIENT_ID / SECRET not set",
  });
  try {
    accessTokenMemo.delete(connectionId);
    const client = await getGoogleClient(ctx, connectionId);
    const customers = await client.listAccessibleCustomers();
    checks.push({ id: "token_refresh", label: "Refresh token", status: "pass", detail: "Access token refreshed successfully" });
    checks.push({ id: "accessible", label: "Accessible customers", status: customers.length ? "pass" : "warn", detail: customers.length ? customers.join(", ") : "No customers accessible with this Google user" });
    const accounts = await ctx.db.select().from(adAccounts).where(and(eq(adAccounts.connectionId, connectionId), eq(adAccounts.isManaged, true)));
    for (const acc of accounts.slice(0, 20)) {
      try {
        const c = client.withLoginCustomerId(acc.loginCustomerId ?? acc.externalId);
        await c.search(acc.externalId, "SELECT customer.id FROM customer", { operation: "diagnostics.customer" });
        checks.push({
          id: `account:${acc.id}`,
          label: `Account ${acc.name}`,
          status: "pass",
          detail: `${acc.externalId}${acc.loginCustomerId ? ` via manager ${acc.loginCustomerId}` : " (direct access)"}${acc.isTestAccount ? " · TEST ACCOUNT" : ""}`,
        });
      } catch (e) {
        checks.push({ id: `account:${acc.id}`, label: `Account ${acc.name}`, status: "fail", detail: e instanceof Error ? e.message : String(e) });
      }
    }
  } catch (e) {
    checks.push({ id: "token_refresh", label: "Refresh token", status: "fail", detail: e instanceof Error ? e.message : String(e) });
  }
  const day = new Date().toISOString().slice(0, 10);
  const requestsToday = Number((await ctx.redis.get(`adcontrol:quota:google:requests:${day}`).catch(() => null)) ?? 0);
  checks.push({ id: "quota", label: "API requests today", status: "info", detail: `${requestsToday} requests (Basic access: 15,000 operations/day; Standard: higher)` });
  return { checks, quota: { requestsToday } };
}

/**
 * Re-encrypts every stored provider token that was encrypted with an older key, so an old key can be
 * removed from ENCRYPTION_PREVIOUS_KEYS after a rotation. Values are decrypted and re-encrypted in memory
 * only; nothing is logged. Each row is updated only if it still holds the ciphertext that was read.
 */
export async function reencryptStoredTokens(ctx: Pick<Ctx, "db" | "keyring">): Promise<{ checked: number; reencrypted: number }> {
  let checked = 0;
  let reencrypted = 0;
  const rotate = (value: string | null, aad: string): string | null => {
    if (!value) return null;
    checked++;
    if (!needsReencryption(ctx.keyring, value)) return null;
    return encrypt(ctx.keyring, decrypt(ctx.keyring, value, aad), aad);
  };

  for (const row of await ctx.db.select({ id: metaConnections.id, access: metaConnections.accessTokenEncrypted }).from(metaConnections)) {
    const access = rotate(row.access, AAD.metaAccessToken);
    if (!access) continue;
    const updated = await ctx.db
      .update(metaConnections)
      .set({ accessTokenEncrypted: access, updatedAt: new Date() })
      .where(and(eq(metaConnections.id, row.id), eq(metaConnections.accessTokenEncrypted, row.access)))
      .returning({ id: metaConnections.id });
    reencrypted += updated.length;
  }

  for (const row of await ctx.db
    .select({ id: googleConnections.id, refresh: googleConnections.refreshTokenEncrypted, access: googleConnections.accessTokenEncrypted })
    .from(googleConnections)) {
    const refresh = rotate(row.refresh, AAD.googleRefreshToken);
    const access = rotate(row.access, AAD.googleAccessToken);
    if (!refresh && !access) continue;
    const updated = await ctx.db
      .update(googleConnections)
      .set({ ...(refresh ? { refreshTokenEncrypted: refresh } : {}), ...(access ? { accessTokenEncrypted: access } : {}), updatedAt: new Date() })
      .where(
        and(
          eq(googleConnections.id, row.id),
          eq(googleConnections.refreshTokenEncrypted, row.refresh),
          row.access === null ? isNull(googleConnections.accessTokenEncrypted) : eq(googleConnections.accessTokenEncrypted, row.access),
        ),
      )
      .returning({ id: googleConnections.id });
    reencrypted += updated.length * ((refresh ? 1 : 0) + (access ? 1 : 0));
  }
  return { checked, reencrypted };
}

const TOKEN_WARNING_DAYS = 7;

/**
 * Warns (once a day) when a Meta connection's token or its data-access window ends within a week, so someone can
 * reconnect before syncing stops. System-user tokens that never expire report no expiry and never warn.
 */
export async function warnIfMetaTokenExpiring(ctx: Ctx, connectionId: string, now = new Date()): Promise<"expiring" | "ok"> {
  const [row] = await ctx.db
    .select({ tokenExpiresAt: metaConnections.tokenExpiresAt, dataAccessExpiresAt: metaConnections.dataAccessExpiresAt, name: advertisingConnections.displayName })
    .from(metaConnections)
    .innerJoin(advertisingConnections, eq(advertisingConnections.id, metaConnections.connectionId))
    .where(eq(metaConnections.connectionId, connectionId))
    .limit(1);
  if (!row) return "ok";
  const limit = now.getTime() + TOKEN_WARNING_DAYS * 86_400_000;
  const ends = [row.tokenExpiresAt, row.dataAccessExpiresAt].filter((d): d is Date => d !== null && d.getTime() < limit);
  if (ends.length === 0) return "ok";
  const first = new Date(Math.min(...ends.map((d) => d.getTime())));
  const expired = first.getTime() <= now.getTime();
  await notify(ctx, {
    type: "connection.expiring",
    severity: expired ? "critical" : "warning",
    title: expired ? `Meta connection ${row.name} has expired` : `Meta connection ${row.name} expires soon`,
    body: `Access ${expired ? "ended" : "ends"} on ${first.toISOString().slice(0, 10)}. Reconnect Meta in Connections to keep syncing and managing these ad accounts.`,
    link: "/connections",
    dedupeKey: `meta-token-expiry:${connectionId}`,
    dedupeWindowMinutes: 1440,
  });
  return "expiring";
}
