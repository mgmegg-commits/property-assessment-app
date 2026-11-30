/**
 * One sign-in: a username and password from APP_USERNAME and APP_PASSWORD.
 * Signing in sets a signed, HttpOnly session cookie, valid for 30 days, signed
 * with SESSION_SECRET. Changing the username, the secret or (by signing out)
 * nothing else signs everyone out.
 *
 * v1's sign-in screen asks only for the password; the script the server adds
 * to v1's page (public/v1-extras.js) puts a Username box above it.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

export const SESSION_COOKIE = "crb_session";
const SESSION_DAYS = 30;
const MAX_FAILURES_PER_MINUTE = 10;

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export interface AuthConfig {
  username: string;
  password: string;
  sessionSecret: string;
  secureCookies: boolean;
}

export class TooManyAttempts extends Error {
  readonly statusCode = 429;
  constructor() { super("Too many attempts. Wait a minute and try again."); }
}
export class WrongSignIn extends Error {
  readonly statusCode = 401;
  constructor() { super("That username or password isn't right."); }
}

export function createAuth(config: AuthConfig) {
  const failuresByAddress = new Map<string, number[]>();
  // The username is signed too, so changing APP_USERNAME signs everyone out.
  const sign = (expires: string) => createHmac("sha256", config.sessionSecret).update(`${config.username}\n${expires}`).digest("base64url");

  function isAuthenticated(request: Request): boolean {
    const token = readCookie(request, SESSION_COOKIE);
    if (!token) return false;
    const [expires = "", signature = ""] = token.split(".");
    return Number(expires) > Date.now() && safeEqual(signature, sign(expires));
  }

  /** Wrong sign-ins from this address in the last minute. (Signing in correctly doesn't count.) */
  function recentFailures(ip: string): number[] {
    const now = Date.now();
    const recent = (failuresByAddress.get(ip) || []).filter((t) => now - t < 60_000);
    failuresByAddress.set(ip, recent);
    return recent;
  }

  function login(request: Request, response: Response, body: unknown): void {
    const { username, password } = (body && typeof body === "object" ? body : {}) as { username?: unknown; password?: unknown };
    const failures = recentFailures(request.ip ?? "unknown");
    if (failures.length >= MAX_FAILURES_PER_MINUTE) throw new TooManyAttempts();
    // Both are compared every time, so a wrong username takes as long as a wrong password.
    const userOk = typeof username === "string" && safeEqual(username.trim().toLowerCase(), config.username.trim().toLowerCase());
    const passwordOk = typeof password === "string" && safeEqual(password, config.password);
    if (!userOk || !passwordOk) {
      failures.push(Date.now());
      throw new WrongSignIn();
    }
    const expires = String(Date.now() + SESSION_DAYS * 86_400_000);
    response.setHeader("set-cookie", [`${SESSION_COOKIE}=${expires}.${sign(expires)}`, "Path=/", "HttpOnly", "SameSite=Lax",
      `Max-Age=${SESSION_DAYS * 86_400}`, config.secureCookies ? "Secure" : ""].filter(Boolean).join("; "));
  }

  function logout(response: Response): void {
    response.setHeader("set-cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  return { isAuthenticated, login, logout };
}

export type Auth = ReturnType<typeof createAuth>;
