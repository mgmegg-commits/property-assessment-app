/**
 * Plain one-line logs on standard output (Render shows them under Logs).
 * Secrets are never logged.
 */
import type { LogLevel } from "./config.js";

const ORDER: Record<LogLevel, number> = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

export interface Log {
  error(message: string, error?: unknown): void;
  warn(message: string, error?: unknown): void;
  info(message: string): void;
  debug(message: string): void;
}

export function createLog(level: LogLevel = "info"): Log {
  const write = (at: Exclude<LogLevel, "silent">, message: string, error?: unknown) => {
    if (ORDER[at] > ORDER[level]) return;
    const detail = error instanceof Error ? ` ${error.stack ?? error.message}` : error === undefined ? "" : ` ${String(error)}`;
    (at === "error" || at === "warn" ? console.error : console.log)(`${new Date().toISOString()} ${at.toUpperCase()} ${message}${detail}`);
  };
  return {
    error: (message, error) => write("error", message, error),
    warn: (message, error) => write("warn", message, error),
    info: (message) => write("info", message),
    debug: (message) => write("debug", message),
  };
}

export const silentLog: Log = createLog("silent");
