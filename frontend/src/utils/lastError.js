const KEY = "hei_last_error_id";
let memory = null;

export function recordLastErrorId(headers) {
  if (!headers) return;
  const id = headers["x-request-id"] || headers["X-Request-Id"];
  if (!id) return;
  memory = String(id);
  try {
    sessionStorage.setItem(KEY, memory);
  } catch {
    // Storage can be unavailable in private modes; the in-memory value still works.
  }
}

export function getLastErrorId() {
  if (memory) return memory;
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearLastErrorId() {
  memory = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Ignore unavailable storage.
  }
}
