/**
 * The one sign-in (APP_USERNAME and APP_PASSWORD), the health check and v1's
 * page. Every other route needs the sign-in; the API tests check each one.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadV1Page, type V1Page } from "../src/v1page.js";
import { PASSWORD, USERNAME, V1_WEB, startTestApp, type TestApp } from "./helpers.js";

let app: TestApp;
let v1Page: V1Page;

beforeAll(async () => {
  v1Page = loadV1Page(V1_WEB);
  app = await startTestApp({ v1Page });
});
afterAll(() => app.close());

describe("GET /health", () => {
  it("answers OK, with no data and no sign-in", async () => {
    const response = await app.anonymous("GET", "/health");
    expect(response.status).toBe(200);
    expect(response.text).toBe("OK");
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 503 when the database can't be used", async () => {
    const broken = await startTestApp();
    broken.db.close();
    const response = await broken.anonymous("GET", "/health");
    expect(response.status).toBe(503);
    await broken.close().catch(() => {});
  });
});

describe("signing in", () => {
  it("needs the right username and password", async () => {
    const tries: [unknown, unknown, number][] = [
      [USERNAME, "nope", 401], ["someone", PASSWORD, 401], [undefined, PASSWORD, 401], [USERNAME, undefined, 401], ["", "", 401],
      [USERNAME, PASSWORD, 200],
    ];
    for (const [username, password, status] of tries) {
      const response = await app.anonymous("POST", "/api/login", { username, password });
      expect(response.status, `${String(username)} / ${String(password)}`).toBe(status);
      if (status === 401) expect(response.json).toEqual({ error: "That username or password isn't right." });
    }
  });

  it("the username ignores capitals and spaces (an iPad capitalizes the first letter); the password doesn't", async () => {
    expect((await app.anonymous("POST", "/api/login", { username: " Cecil ", password: PASSWORD })).status).toBe(200);
    expect((await app.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD.toUpperCase() })).status).toBe(401);
  });

  it("sets v1's cookie: HttpOnly, SameSite=Lax, 30 days; Secure when asked", async () => {
    const response = await app.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD });
    expect(response.headers.get("set-cookie")).toMatch(/^crb_session=\d+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    const secure = await startTestApp({ config: { secureCookies: true } });
    const secureLogin = await secure.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD });
    expect(secureLogin.headers.get("set-cookie")).toMatch(/; Secure$/);
    await secure.close();
  });

  it("/api/session says whether this browser is signed in", async () => {
    expect((await app.anonymous("GET", "/api/session")).json).toMatchObject({ app: "cecils-report-builder", authenticated: false, drafting: false });
    const own = await startTestApp();
    await own.signIn();
    expect((await own.call("GET", "/api/session")).json.authenticated).toBe(true);
    // Signing out works the way v1's page sends it: JSON content type, no body.
    const out = await own.call("POST", "/api/logout", undefined, { "content-type": "application/json" });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    await own.close();
  });

  it("a forged, expired or other copy's cookie doesn't sign in", async () => {
    const other = await startTestApp({ config: { sessionSecret: "another-copy-secret-0123456789" } });
    const login = await other.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD });
    const otherCookie = String(login.headers.get("set-cookie")).split(";")[0]!;
    await other.close();
    for (const cookie of ["crb_session=99999999999999.abc", "crb_session=1.abc", otherCookie]) {
      expect((await app.anonymous("GET", "/api/session", undefined, { cookie })).json.authenticated, cookie).toBe(false);
    }
  });

  it("changing APP_USERNAME signs everyone out", async () => {
    const first = await startTestApp();
    await first.signIn();
    const login = await first.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD });
    const cookie = String(login.headers.get("set-cookie")).split(";")[0]!;
    const renamed = await startTestApp({ config: { username: "someone-else", sessionSecret: first.config.sessionSecret } });
    expect((await renamed.anonymous("GET", "/api/session", undefined, { cookie })).json.authenticated).toBe(false);
    await first.close();
    await renamed.close();
  });

  it("ten wrong sign-ins in a minute lock that address out for a minute; right ones don't count", async () => {
    const own = await startTestApp();
    const login = (password: string) => own.anonymous("POST", "/api/login", { username: USERNAME, password }, { "x-forwarded-for": "10.0.0.9" });
    for (let i = 0; i < 12; i++) expect((await login(PASSWORD)).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await login("wrong")).status).toBe(401);
    const locked = await login(PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.json).toEqual({ error: "Too many attempts. Wait a minute and try again." });
    // Another address isn't affected.
    expect((await own.anonymous("POST", "/api/login", { username: USERNAME, password: PASSWORD }, { "x-forwarded-for": "10.0.0.10" })).status).toBe(200);
    await own.close();
  });

  it("a request body that isn't JSON is refused in words", async () => {
    const response = await app.anonymous("POST", "/api/login", "{not json", { "content-type": "application/json" });
    expect(response.status).toBe(400);
    expect(response.json).toEqual({ error: "The request body isn't valid JSON." });
  });
});

describe("v1's page", () => {
  it("is served at / without signing in (it shows its own sign-in screen), with the extras script added", async () => {
    const response = await app.anonymous("GET", "/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/html/);
    expect(response.body.equals(v1Page.html)).toBe(true);
    expect(response.text).toContain('<script src="/app/v1-extras.js" defer></script>\n</body>');
    expect(response.headers.get("content-security-policy")).toBe(v1Page.contentSecurityPolicy);
  });

  it("the extras script is public (it holds no data)", async () => {
    const response = await app.anonymous("GET", "/app/v1-extras.js");
    expect(response.status).toBe(200);
    expect(response.text).toContain("crbUsername");
    expect(response.text).toContain("crbPhoneFit");
  });
});

describe("everything else needs the sign-in", () => {
  it("an API call gets 401 in words; a page goes to the sign-in screen", async () => {
    const api = await app.anonymous("GET", "/api/anything");
    expect(api.status).toBe(401);
    expect(api.json).toEqual({ error: "Sign in first." });
    const page = await app.anonymous("GET", "/backup", undefined, { accept: "text/html" });
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe("/");
  });

  it("signed in, an unknown address is a 404", async () => {
    const own = await startTestApp();
    await own.signIn();
    expect((await own.call("GET", "/api/nothing-here")).status).toBe(404);
    await own.close();
  });

  it("every response carries the security headers", async () => {
    const response = await app.anonymous("GET", "/api/session");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("x-powered-by")).toBeNull();
  });
});
