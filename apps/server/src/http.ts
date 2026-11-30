/** Small helpers for routes. */
import type { NextFunction, Request, Response } from "express";

/** An error with the status code to answer; its message is shown to the person. */
export class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

/**
 * Wraps a route so a thrown error (or a rejected promise) reaches the error
 * handler, and whatever it returns is sent as JSON.
 */
export const handle = (fn: (request: Request, response: Response) => unknown) =>
  (request: Request, response: Response, next: NextFunction): void => {
    Promise.resolve()
      .then(() => fn(request, response))
      .then((result) => {
        if (result !== undefined && !response.headersSent) response.json(result);
      }, next);
  };
