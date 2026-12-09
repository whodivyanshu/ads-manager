import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Env } from "../config/env";

/** Where creative files (images, videos) are kept. Keys are relative, slash-separated paths such as `media/2026/12/<uuid>.jpg`. */
export interface ObjectStorage {
  readonly driver: "local" | "s3";
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  getBuffer(key: string): Promise<Buffer>;
  getStream(key: string): Promise<{ stream: Readable; size: number | null }>;
  /** True if the object exists. Throws only when the backend itself is unreachable (used by the readiness check). */
  exists(key: string): Promise<boolean>;
}

export class ObjectNotFoundError extends Error {
  /** The API error handler maps 4xx statusCode errors directly, so a missing file is a 404, not a 500. */
  readonly statusCode = 404;
  constructor(readonly key: string) {
    super("The stored file for this asset could not be found");
    this.name = "ObjectNotFoundError";
  }
}

/** Rejects absolute paths, `..` segments and odd characters so a key can never escape the storage root. */
export function assertSafeKey(key: string): string {
  if (!key || key.length > 512 || key.startsWith("/") || key.includes("\\") || !/^[\w\-./]+$/.test(key)) {
    throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
  }
  if (key.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
  }
  return key;
}

const isNotFound = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";

export class LocalObjectStorage implements ObjectStorage {
  readonly driver = "local" as const;
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  private pathFor(key: string): string {
    const full = path.resolve(this.root, assertSafeKey(key));
    if (!full.startsWith(this.root + path.sep)) throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
    return full;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const full = this.pathFor(key);
    await mkdir(path.dirname(full), { recursive: true });
    // Write to a temp file and rename so readers never see a partial file.
    const tmp = `${full}.${randomUUID()}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, full);
  }

  async getBuffer(key: string): Promise<Buffer> {
    try {
      return await readFile(this.pathFor(key));
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError(key);
      throw err;
    }
  }

  async getStream(key: string): Promise<{ stream: Readable; size: number | null }> {
    const full = this.pathFor(key);
    try {
      const info = await stat(full);
      return { stream: createReadStream(full), size: info.size };
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError(key);
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    const full = this.pathFor(key);
    // The root must be usable; create it on first use so a fresh install reports ready.
    await mkdir(this.root, { recursive: true });
    try {
      await stat(full);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }
}

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle: boolean;
}

export class S3ObjectStorage implements ObjectStorage {
  readonly driver = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(opts: S3StorageOptions) {
    this.bucket = opts.bucket;
    this.client = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint,
      forcePathStyle: opts.forcePathStyle,
      credentials:
        opts.accessKeyId && opts.secretAccessKey ? { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } : undefined,
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key), Body: body, ContentType: contentType, ContentLength: body.length }),
    );
  }

  private async get(key: string) {
    try {
      return await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key) }));
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === "NoSuchKey" || name === "NotFound") throw new ObjectNotFoundError(key);
      throw err;
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const res = await this.get(key);
    if (!res.Body) throw new ObjectNotFoundError(key);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async getStream(key: string): Promise<{ stream: Readable; size: number | null }> {
    const res = await this.get(key);
    if (!res.Body) throw new ObjectNotFoundError(key);
    return { stream: res.Body as Readable, size: res.ContentLength ?? null };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key) }));
      return true;
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404) return false;
      throw err;
    }
  }
}

export function createObjectStorage(env: Env): ObjectStorage {
  if (env.STORAGE_DRIVER === "s3") {
    if (!env.S3_BUCKET) throw new Error("S3_BUCKET is required when STORAGE_DRIVER=s3");
    return new S3ObjectStorage({
      bucket: env.S3_BUCKET,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
  }
  return new LocalObjectStorage(env.STORAGE_LOCAL_DIR);
}
