/**
 * The web server (Express).
 *
 *   GET /health           public: "OK" when the app and its database work (Render's health check)
 *   GET /                 v1's front end (apps/v1-web), served unchanged, plus one script tag
 *   GET /app/…            public: the app's own scripts and styles (no data in them)
 *   /api/session, /api/login, /api/logout   public: sign-in
 *   /api/…, /files/…      v1's API (v1api.ts): reports, settings, documents, photos, drafting
 *   /api/issued/…         issued reports: frozen copies and their PDFs (issue.ts)
 *   /api/backup, /api/import   a full backup (.tar), and importing v1's or v2's (backup.ts)
 *   GET /backup           the "PDFs & backup" page
 *
 * Everything else needs the sign-in cookie.
 */
import express, { type ErrorRequestHandler, type Express, type Request, type Response } from "express";
import { createAuth } from "./auth.js";
import { backupApi } from "./backup.js";
import type { ClaudeClient } from "./claude.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { silentLog, type Log } from "./log.js";
import { DraftingService } from "./drafting.js";
import { HttpError } from "./http.js";
import { IssuedReports, checkNotFrozen, issuedApi } from "./issue.js";
import { CONTENT_SECURITY_POLICY, securityHeaders } from "./security.js";
import { Storage } from "./storage.js";
import { v1Api } from "./v1api.js";
import type { V1Page } from "./v1page.js";

export const PUBLIC_DIR = new URL("../public/", import.meta.url).pathname;

/** The app's own pages: the strict policy, plus v1's PDF libraries (jsPDF), which v1's PDF code loads from cdnjs. */
export const PAGE_CSP = CONTENT_SECURITY_POLICY.replace("script-src 'self'", "script-src 'self' https://cdnjs.cloudflare.com");

export type AppConfig = Pick<Config, "env" | "username" | "password" | "sessionSecret" | "secureCookies" | "dataDir" | "draftModel" | "trainingExamples" | "claudeConfigured">;

export interface AppOptions {
  config: AppConfig;
  db: Db;
  version: string;
  /** v1's front end, served at "/". */
  v1Page?: V1Page | null;
  /** The Claude client (a fake in tests); created from ANTHROPIC_API_KEY when first needed otherwise. */
  claude?: ClaudeClient | null;
  log?: Log;
}

export function buildApp({ config, db, version, v1Page = null, claude = null, log = silentLog }: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  // Render (and Caddy on a Mac) sit in front of the app and pass on the visitor's address.
  app.set("trust proxy", true);
  app.use(securityHeaders);

  const auth = createAuth(config);
  const json = express.json({ limit: "4mb" });
  const storage = new Storage(db, config.dataDir);
  const drafting = new DraftingService(storage, claude, config, log);
  // A restart leaves running drafts unfinished; say so instead of spinning forever.
  drafting.failInterruptedJobs();

  /* ---------- Public ---------- */
  app.get("/health", (_request, response) => {
    try {
      db.prepare("SELECT 1").get();
      response.type("text/plain").send("OK");
    } catch (error) {
      log.warn("Health check: database unavailable", error);
      response.status(503).type("text/plain").send("Database unavailable");
    }
  });

  if (v1Page) {
    const sendV1 = (_request: Request, response: Response) => {
      response
        .setHeader("cache-control", "no-cache")
        .setHeader("content-security-policy", v1Page.contentSecurityPolicy)
        .type("html")
        .send(v1Page.html);
    };
    app.get(["/", "/index.html"], sendV1);
    app.get("/api/v1-version", (_request, response) => { response.json(v1Page.version); });
    app.get("/app/v1-pdf.js", (_request, response) => {
      response.setHeader("cache-control", "no-cache").type("text/javascript").send(v1Page.pdfScript);
    });
  }

  // The app's own scripts and styles, and v1's PDF code (built from the same pinned commit).
  app.use("/app", express.static(PUBLIC_DIR, { index: false, setHeaders: (response) => response.setHeader("cache-control", "no-cache") }));

  app.get("/api/session", (request, response) => {
    response.json({ app: "cecils-report-builder", version, authenticated: auth.isAuthenticated(request), drafting: config.claudeConfigured });
  });
  app.post("/api/login", json, (request, response) => {
    auth.login(request, response, request.body);
    response.json({ ok: true });
  });
  app.post("/api/logout", json, (_request, response) => {
    auth.logout(response);
    response.json({ ok: true });
  });

  /* ---------- Everything below needs the sign-in ---------- */
  app.use((request, response, next) => {
    if (auth.isAuthenticated(request)) return next();
    // A page (not an API call) goes to the sign-in screen, which is v1's home page.
    if (request.method === "GET" && request.accepts(["json", "html"]) === "html" && !request.path.startsWith("/api/")) return response.redirect(303, "/");
    response.status(401).json({ error: "Sign in first." });
  });

  const issued = new IssuedReports(db, storage);
  app.use(v1Api({ storage, drafting, onReportSaving: [checkNotFrozen], onReportSaved: (doc) => issued.recordIfIssued(doc) }));
  app.use(issuedApi(issued, storage));
  app.use(backupApi(storage, issued, version));

  // The app's own page: issued reports' PDFs, backup and import. It loads its data from the API.
  app.get("/backup", (_request, response) => {
    response.setHeader("content-security-policy", PAGE_CSP).setHeader("cache-control", "no-cache");
    response.sendFile("backup.html", { root: PUBLIC_DIR });
  });

  app.use((_request, response) => { response.status(404).json({ error: "Not found." }); });

  const onError: ErrorRequestHandler = (error: Error & { statusCode?: number; status?: number; type?: string }, request, response, _next) => {
    let status = error.statusCode ?? error.status ?? 500;
    if (status < 400) status = 500;
    let message = error.message;
    if (error.type === "entity.parse.failed") message = "The request body isn't valid JSON.";
    if (error.type === "entity.too.large") message = "That upload is too large.";
    // An error the app meant (HttpError, or any 4xx) is explained; anything else is logged and kept vague.
    const meant = error instanceof HttpError || status < 500;
    if (!meant) log.error(`${request.method} ${request.path} failed`, error);
    if (response.headersSent) return response.end();
    response.status(status).json({ error: meant ? message : "Something went wrong on the website." });
  };
  app.use(onError);

  return app;
}
