/**
 * render.yaml (the Render Blueprint) says what the deploy guide says: one
 * Starter web service, a 10 GB disk at /var/data holding DATA_DIR, the health
 * check at /health, and the secrets set in Render's dashboard, never here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);
const blueprint = readFileSync(new URL("render.yaml", root), "utf8");
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

/** The value set for an environment variable in render.yaml, or "sync: false". */
function envVar(key: string): string | null {
  const match = new RegExp(`- key: ${key}\\n\\s+(value: .+|sync: false)`).exec(blueprint);
  return match ? match[1]!.trim() : null;
}

describe("render.yaml", () => {
  it("is one web service on the Starter plan, built and started with the repository's own scripts", () => {
    expect(blueprint.match(/- type: /g)).toHaveLength(1);
    expect(blueprint).toMatch(/- type: web\n\s+name: cecils-report-builder\n\s+runtime: node\n\s+plan: starter\n/);
    expect(blueprint).toMatch(/buildCommand: npm ci --include=dev && npm run build\n/);
    expect(blueprint).toMatch(/startCommand: npm start\n/);
    expect(pkg.scripts.start).toMatch(/apps\/server\/dist\/main\.js$/);
    expect(pkg.scripts.build).toContain("apps/server");
  });

  it("has a 10 GB persistent disk at /var/data, and the app keeps everything there", () => {
    expect(blueprint).toMatch(/disk:\n\s+name: data\n\s+mountPath: \/var\/data\n\s+sizeGB: 10\n/);
    expect(envVar("DATA_DIR")).toBe("value: /var/data");
  });

  it("checks /health, and marks the cookie Secure (Render is HTTPS only)", () => {
    expect(blueprint).toMatch(/healthCheckPath: \/health\n/);
    expect(envVar("SECURE_COOKIES")).toBe('value: "1"');
  });

  it("leaves every secret to be set in Render's dashboard", () => {
    for (const key of ["APP_USERNAME", "APP_PASSWORD", "SESSION_SECRET", "ANTHROPIC_API_KEY"]) expect(envVar(key), key).toBe("sync: false");
  });

  it("runs on a Node version with node:sqlite built in", () => {
    const nvmrc = readFileSync(new URL(".nvmrc", root), "utf8").trim();
    expect(Number(nvmrc.split(".")[0])).toBeGreaterThanOrEqual(22);
    expect(pkg.engines.node).toBe(">=22.12");
  });
});
