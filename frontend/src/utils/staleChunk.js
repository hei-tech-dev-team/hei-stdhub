const KEY = "hei_chunk_reload";

// A deploy removes the old hashed chunks, so a tab opened before it cannot lazy-load pages anymore.
// Messages from Chromium, Firefox and Safari, in that order.
const STALE_CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/** True when a reload should fix the error. At most one per minute, so a real outage cannot loop. */
export function shouldReloadForChunk(error, storage = window.sessionStorage, now = Date.now()) {
  if (!STALE_CHUNK.test(error?.message || "")) return false;
  try {
    if (now - Number(storage.getItem(KEY)) < 60_000) return false;
    storage.setItem(KEY, String(now));
    return true;
  } catch {
    return false; // No storage means no loop guard: show the error page instead.
  }
}
