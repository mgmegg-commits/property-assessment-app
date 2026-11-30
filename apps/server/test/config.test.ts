import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const base = { APP_USERNAME: "cecil", APP_PASSWORD: "pw", SESSION_SECRET: "0123456789abcdef0123" };

describe("loadConfig", () => {
  it("defaults to a real (production) copy with no test data, data in ./data", () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({ env: "production", loadFixtures: false, port: 3000, host: "0.0.0.0", fixturesDir: null, logLevel: "info",
      username: "cecil", password: "pw", secureCookies: false, draftModel: "claude-opus-5-5", trainingExamples: 3, claudeConfigured: false });
    expect(config.dataDir).toMatch(/[/\\]data$/);
  });

  it("needs the username, password and session secret, and says which", () => {
    expect(() => loadConfig({ ...base, APP_USERNAME: "" })).toThrow(/Set APP_USERNAME/);
    expect(() => loadConfig({ ...base, APP_USERNAME: undefined })).toThrow(/Set APP_USERNAME/);
    expect(() => loadConfig({ ...base, APP_PASSWORD: "" })).toThrow(/Set APP_PASSWORD/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: undefined })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: "short" })).toThrow(/at least 16/);
  });

  it("keeps everything under DATA_DIR (Render's disk at /var/data)", () => {
    expect(loadConfig({ ...base, DATA_DIR: "/var/data" }).dataDir).toBe("/var/data");
  });

  it("reads drafting and HTTPS-only cookies", () => {
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "sk-test", SECURE_COOKIES: "1" })).toMatchObject({ claudeConfigured: true, secureCookies: true });
  });

  it("reads a development copy that loads test data", () => {
    const config = loadConfig({ ...base, APP_ENV: "development", LOAD_FIXTURES: "1", FIXTURES_DIR: "/fixtures", PORT: "3100" });
    expect(config).toMatchObject({ env: "development", loadFixtures: true, fixturesDir: "/fixtures", port: 3100 });
  });

  it("refuses to load test data into a real copy", () => {
    expect(() => loadConfig({ ...base, LOAD_FIXTURES: "1", FIXTURES_DIR: "/fixtures" })).toThrow(/only be loaded in a development copy/);
    expect(() => loadConfig({ ...base, APP_ENV: "development", LOAD_FIXTURES: "1" })).toThrow(/FIXTURES_DIR/);
  });

  it("rejects values it doesn't know, in words", () => {
    expect(() => loadConfig({ ...base, APP_ENV: "staging" })).toThrow(/APP_ENV must be production or development/);
    expect(() => loadConfig({ ...base, PORT: "eighty" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, SECURE_COOKIES: "yes" })).toThrow(/SECURE_COOKIES must be 0 or 1/);
  });
});
