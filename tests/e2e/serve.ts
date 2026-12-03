/**
 * Starts the built server for the browser tests: an empty data folder (a new
 * SQLite database and no photos), as a production copy, with a stand-in for
 * Claude so drafting can be tested without a key or the internet.
 *
 * The stand-in answers each draft with the answer a test gave for that
 * property (the prompt's "Property: <name>" line), or an empty draft, and
 * keeps every prompt. Only this test server has these routes:
 *
 *   PUT /__e2e/claude/:property   the answer for that property's next drafts
 *   GET /__e2e/claude/:property   the prompts sent for it: [{ prompt, schemaKeys }]
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { buildApp } from "../../apps/server/dist/app.js";
import type { ClaudeClient } from "../../apps/server/dist/claude.js";
import { loadConfig } from "../../apps/server/dist/config.js";
import { openDatabase } from "../../apps/server/dist/db.js";
import { migrate } from "../../apps/server/dist/migrate.js";
import { loadV1Page } from "../../apps/server/dist/v1page.js";

Object.assign(process.env, {
  APP_ENV: "production",
  HOST: "127.0.0.1",
  PORT: process.env.PORT ?? "3100",
  LOG_LEVEL: "warn",
  APP_USERNAME: "cecil",
  APP_PASSWORD: "e2e-password",
  SESSION_SECRET: "e2e-session-secret-0123456789abcdef",
  DATA_DIR: mkdtempSync(path.join(tmpdir(), "crb-e2e-data-")),
  // Drafting is on, with the stand-in below; nothing is sent to Anthropic.
  ANTHROPIC_API_KEY: "e2e-stand-in",
});

/* eslint-disable @typescript-eslint/no-explicit-any -- requests and answers are plain JSON */
const EMPTY_DRAFT = { issues: [], subsections: [], sections: [], excludePhotos: [] };
const answers = new Map<string, unknown>();
const prompts = new Map<string, { prompt: string; schemaKeys: string[] }[]>();
const claude: ClaudeClient = {
  beta: { messages: { stream(params: any) {
    const prompt: string = params.messages[0].content;
    const property = prompt.match(/^Property: (.*?)(?: \([^)]*\))?$/m)?.[1] ?? "";
    const schemaKeys = Object.keys(params.output_config?.format?.schema?.properties ?? {}).sort();
    prompts.set(property, [...(prompts.get(property) ?? []), { prompt, schemaKeys }]);
    const parsed = /You proofread/.test(prompt) ? { fixes: [] } : structuredClone(answers.get(property) ?? EMPTY_DRAFT);
    return { finalMessage: async () => ({ stop_reason: "end_turn", parsed_output: parsed }) };
  } } },
};

const config = loadConfig();
const db = openDatabase(config.dataDir);
migrate(db);
const app = buildApp({ config, db, version: "e2e", v1Page: loadV1Page(config.v1Web), claude });

const server = express();
server.put("/__e2e/claude/:property", express.json({ limit: "1mb" }), (request, response) => {
  answers.set(request.params.property, request.body);
  response.json({ ok: true });
});
server.get("/__e2e/claude/:property", (request, response) => { response.json(prompts.get(request.params.property) ?? []); });
server.use(app);
server.listen(config.port, config.host);
