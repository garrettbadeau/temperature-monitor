// Request validation (types, ranges, formats) is done by express-openapi-validator against
// packages/openapi. What is left here are checks the spec can't express, plus error handling.
import { Request, Response } from "express";

/** A request the spec allows but the server can't honor; becomes a 400. */
export class ValidationError extends Error {}

/** Optional ISO-8601 `start` / `end` strings (already format-checked by the spec) as Dates. */
export function parseTimeRange(query: { start?: string; end?: string }): { start?: Date; end?: Date } {
  const start = query.start ? new Date(query.start) : undefined;
  const end = query.end ? new Date(query.end) : undefined;
  if (start && end && start > end) throw new ValidationError("start must be before end");
  return { start, end };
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
