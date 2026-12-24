/* global __APP_VERSION__ */
import { getLastErrorId } from "./lastError.js";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export const APP_VERSION =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

export function sanitizeRoute(pathname = "/") {
  return String(pathname)
    .split(/[?#]/)[0]
    .replace(UUID, "[id]")
    .replace(/^\/user\/[^/]+/, "/user/[ref]")
    .replace(/^\/reset-password\/[^/]+/, "/reset-password/[token]");
}

export function describeClient(userAgent = "") {
  const ua = String(userAgent);
  let browser = "Navigateur inconnu";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";

  let os = "Système inconnu";
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/Linux/.test(ua)) os = "Linux";
  return { browser, os };
}

export function buildReportContext({
  pathname = typeof window !== "undefined" ? window.location.pathname : "/",
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
  now = new Date(),
  version = APP_VERSION,
  lastErrorId = getLastErrorId(),
} = {}) {
  const { browser, os } = describeClient(userAgent);
  const context = {
    route: sanitizeRoute(pathname),
    app_version: version,
    browser,
    os,
    time: now.toISOString(),
  };
  if (lastErrorId) context.last_error_id = String(lastErrorId);
  return context;
}
