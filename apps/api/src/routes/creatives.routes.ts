import { creatives, type AppContext } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actorOf, idParam, ok, parse } from "../lib/http";

const uuidOrNull = z.preprocess((v) => (v === "" || v === "null" ? null : v), z.uuid().nullable().optional());

export async function creativeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/creatives/media", async (req) => {
    const q = parse(
      z.object({
        kind: z.enum(["image", "video"]).optional(),
        brandId: z.uuid().optional(),
        tag: z.string().max(64).optional(),
        search: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(60),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return ok(await creatives.listMediaAssets(ctx, q));
  });

  app.get("/creatives/tags", async () => ok(await creatives.listAllTags(ctx)));

  /** Multipart upload: one file plus optional name, brandId, tags (comma separated) and notes fields. */
  app.post("/creatives/media", { config: { role: "analyst", rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    if (!req.isMultipart()) throw new AppError(ERROR_CODES.VALIDATION, "Send the file as multipart/form-data", 415);
    const file = await req.file();
    if (!file) throw new AppError(ERROR_CODES.VALIDATION, "No file received", 400);
    const buffer = await file.toBuffer();
    if (file.file.truncated) throw new AppError(ERROR_CODES.VALIDATION, `File exceeds the ${ctx.env.MAX_UPLOAD_MB} MB limit`, 413);
    const field = (name: string) => {
      const f = file.fields[name];
      const one = Array.isArray(f) ? f[0] : f;
      return one && "value" in one ? String(one.value) : undefined;
    };
    const meta = parse(
      z.object({
        name: z.string().trim().max(200).optional(),
        brandId: uuidOrNull,
        tags: z.string().max(2000).optional(),
        notes: z.string().max(2000).optional(),
      }),
      { name: field("name"), brandId: field("brandId"), tags: field("tags"), notes: field("notes") },
    );
    const asset = await creatives.uploadMediaAsset(ctx, actorOf(req), {
      buffer,
      filename: file.filename,
      declaredMime: file.mimetype,
      name: meta.name || undefined,
      brandId: meta.brandId ?? null,
      tags: meta.tags?.split(",") ?? [],
      notes: meta.notes ?? null,
    });
    return ok(asset);
  });

  app.get("/creatives/media/:id", async (req) => ok(await creatives.getMediaAsset(ctx, idParam(req))));

  /** Streams the stored file. Served with a locked-down CSP so stored content can never script the app. */
  app.get("/creatives/media/:id/file", { config: { rateLimit: false } }, async (req, reply) => {
    const asset = await creatives.getMediaAsset(ctx, idParam(req));
    const { stream, size } = await ctx.storage.getStream(asset.storageKey);
    reply
      .type(asset.mimeType)
      .header("cache-control", "private, max-age=3600")
      .header("content-security-policy", "default-src 'none'; img-src 'self'; media-src 'self'; sandbox")
      .header("x-content-type-options", "nosniff")
      .header("content-disposition", `inline; filename="${asset.originalFilename.replace(/[^\w.\- ]/g, "_")}"`);
    if (size) reply.header("content-length", size);
    return reply.send(stream);
  });

  app.patch("/creatives/media/:id", { config: { role: "analyst" } }, async (req) => {
    const input = parse(
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        brandId: z.uuid().nullable().optional(),
        notes: z.string().max(2000).nullable().optional(),
        tags: z.array(z.string().max(64)).max(30).optional(),
      }),
      req.body,
    );
    return ok(await creatives.updateMediaAsset(ctx, actorOf(req), idParam(req), input));
  });

  app.delete("/creatives/media/:id", { config: { role: "analyst" } }, async (req) => ok(await creatives.deleteMediaAsset(ctx, actorOf(req), idParam(req))));

  /** Uploads a library asset to an ad account ahead of use (Meta image hash / video, Google image asset). */
  app.post("/creatives/media/:id/push", async (req) => {
    const input = parse(z.object({ adAccountId: z.uuid(), platform: z.enum(["meta", "google"]) }), req.body);
    const id = idParam(req);
    if (input.platform === "meta") return ok(await creatives.ensureMetaMediaUpload(ctx, actorOf(req), id, input.adAccountId));
    return ok({ assetResourceName: await creatives.ensureGoogleImageAsset(ctx, actorOf(req), id, input.adAccountId) });
  });
}
