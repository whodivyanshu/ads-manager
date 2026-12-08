import { GaqlError, isProviderError, type ProviderError } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import * as Sentry from "@sentry/node";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";

function providerStatus(err: ProviderError): { status: number; code: string } {
  switch (err.kind) {
    case "auth":
      return { status: 502, code: ERROR_CODES.PROVIDER_AUTH };
    case "permission":
      return { status: 403, code: ERROR_CODES.PROVIDER_PERMISSION };
    case "rate_limit":
    case "quota":
      return { status: 429, code: ERROR_CODES.PROVIDER_RATE_LIMIT };
    case "validation":
    case "partial_failure":
      return { status: 422, code: ERROR_CODES.PROVIDER };
    case "not_found":
      return { status: 404, code: ERROR_CODES.NOT_FOUND };
    case "configuration":
      return { status: 503, code: ERROR_CODES.CONFIG };
    default:
      return { status: 502, code: ERROR_CODES.PROVIDER };
  }
}

const STATUS_CODES: Record<number, string> = {
  400: ERROR_CODES.VALIDATION,
  401: ERROR_CODES.UNAUTHENTICATED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
  409: ERROR_CODES.CONFLICT,
  413: ERROR_CODES.VALIDATION,
  415: ERROR_CODES.VALIDATION,
  429: ERROR_CODES.RATE_LIMITED,
};

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  const requestId = req.id;
  if (err instanceof AppError || (err as { name?: string }).name === "AppError") {
    const e = err as AppError;
    if (e.statusCode >= 500) req.log.error({ err: e.message, code: e.code }, "request failed");
    return reply.status(e.statusCode).send({ error: { code: e.code, message: e.message, details: e.details, requestId } });
  }
  if (isProviderError(err)) {
    const { status, code } = providerStatus(err);
    req.log.warn({ platform: err.platform, kind: err.kind, providerCode: err.code, providerRequestId: err.requestId }, "provider error");
    if (err.retryAfterMs) reply.header("retry-after", Math.ceil(err.retryAfterMs / 1000));
    return reply.status(status).send({
      error: {
        code,
        message: err.userMessage ?? err.message,
        details: { platform: err.platform, kind: err.kind, providerCode: err.code, providerSubcode: err.subcode, providerRequestId: err.requestId, details: err.details },
        requestId,
      },
    });
  }
  if (err instanceof GaqlError) {
    return reply.status(400).send({ error: { code: ERROR_CODES.VALIDATION, message: err.message, requestId } });
  }
  const status = (err as FastifyError).statusCode;
  if (status && status >= 400 && status < 500) {
    const message =
      status === 413 ? "The upload or request body is too large" : status === 429 ? "Too many requests — slow down and try again shortly" : err.message;
    return reply.status(status).send({ error: { code: STATUS_CODES[status] ?? ERROR_CODES.VALIDATION, message, requestId } });
  }
  req.log.error({ err }, "unhandled error");
  Sentry.captureException(err, { tags: { requestId }, extra: { route: req.routeOptions?.url, method: req.method } });
  return reply.status(500).send({ error: { code: ERROR_CODES.INTERNAL, message: "Something went wrong. The error has been logged.", requestId } });
}
