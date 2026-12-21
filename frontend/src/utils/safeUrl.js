const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Returns the URL when it is safe to put in href/src/window.open: https, or
 * an app-relative path, or http on localhost for development. Anything else
 * (javascript:, data:, protocol-relative //host, garbage) gives null (#139).
 */
export function safeUrl(raw) {
  if (typeof raw !== "string" || !raw) return null;
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return raw;
    if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return raw;
  } catch {
    // not a URL
  }
  return null;
}
