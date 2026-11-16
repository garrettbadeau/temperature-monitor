// Small parsers for query/body values. They throw ValidationError, which the route layer
// turns into a 400; any other error is a server fault (500).
import { Request, Response } from "express";
import { z } from "zod";

export class ValidationError extends Error {}

const isMissing = (value: unknown) => value === undefined || value === "";

export function optionalDate(value: unknown, name: string): Date | undefined {
  if (isMissing(value)) return undefined;
  const date = typeof value === "string" ? new Date(value) : new Date(NaN);
  if (Number.isNaN(date.getTime())) throw new ValidationError(`${name} must be an ISO-8601 date string`);
  return date;
}

export function optionalPositiveNumber(value: unknown, name: string): number | undefined {
  if (isMissing(value)) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new ValidationError(`${name} must be a positive number`);
  return n;
}

export function optionalInteger(value: unknown, name: string, min: number, max: number): number | undefined {
  if (isMissing(value)) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

export function optionalFlag(value: unknown): boolean {
  return value === "1" || value === "true";
}

/** Optional `start` / `end` query params; both inclusive in /data. */
export function parseTimeRange(query: Request["query"]): { start?: Date; end?: Date } {
  const start = optionalDate(query.start, "start");
  const end = optionalDate(query.end, "end");
  if (start && end && start > end) throw new ValidationError("start must be before end");
  return { start, end };
}

/** Validate a request body against a zod schema; failures become a ValidationError (400). */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.join(".");
  throw new ValidationError(field ? `${field}: ${issue.message}` : issue.message);
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** Wraps a handler: ValidationError -> 400, anything else -> logged 500 with `failureMessage`. */
export function withErrorHandling(failureMessage: string, handler: AsyncHandler): AsyncHandler {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      console.error(`${failureMessage}:`, err);
      res.status(500).json({ error: failureMessage });
    }
  };
}
