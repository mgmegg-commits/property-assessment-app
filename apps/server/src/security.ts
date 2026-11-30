/**
 * Security headers on every response. The app's own pages load only its own
 * files (no CDNs), so their content security policy allows 'self' alone.
 * v1's page sets its own (v1page.ts): it has inline code and CDN libraries.
 */
import type { NextFunction, Request, Response } from "express";

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "geolocation=(), microphone=(), payment=()",
  // Reports are private: keep every page out of search engines.
  "x-robots-tag": "noindex, nofollow",
};

/**
 * Express middleware: the headers above, and no caching, set before any route
 * runs. A route that needs something else (v1's page, a photo) sets its own.
 */
export function securityHeaders(_request: Request, response: Response, next: NextFunction): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  response.setHeader("cache-control", "no-store");
  next();
}
