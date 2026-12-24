const PREF_KEY = "hei_shake_report";
const PERMISSION_KEY = "hei_shake_permission";
const CHANGE_EVENT = "hei:shake-change";
let memoryPreference = null;

export function isShakeEnabled() {
  try {
    return localStorage.getItem(PREF_KEY) !== "0";
  } catch {
    return memoryPreference !== false;
  }
}

export function setShakeEnabled(enabled) {
  try {
    localStorage.setItem(PREF_KEY, enabled ? "1" : "0");
    memoryPreference = null;
  } catch {
    // Keep the in-memory fallback when storage is unavailable.
    memoryPreference = enabled;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function needsMotionPermission() {
  return (
    typeof window !== "undefined" &&
    typeof window.DeviceMotionEvent?.requestPermission === "function"
  );
}

export function hasMotionPermission() {
  if (!needsMotionPermission()) return true;
  try {
    return localStorage.getItem(PERMISSION_KEY) === "granted";
  } catch {
    return false;
  }
}

export async function requestMotionPermission() {
  if (!needsMotionPermission()) return true;
  try {
    const result = await window.DeviceMotionEvent.requestPermission();
    if (result === "granted") {
      try {
        localStorage.setItem(PERMISSION_KEY, "granted");
      } catch {
        // Ignore unavailable storage after the user granted the prompt.
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function onShakeChange(handler) {
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}

export function createShakeDetector({
  threshold = 11,
  hitsRequired = 2,
  windowMs = 900,
  cooldownMs = 5000,
  now = () => Date.now(),
} = {}) {
  let hits = [];
  let lastTriggered = -Infinity;
  return (acceleration) => {
    if (!acceleration) return false;
    const { x = 0, y = 0, z = 0 } = acceleration;
    const magnitude = Math.sqrt(x * x + y * y + z * z);
    if (!Number.isFinite(magnitude) || Math.abs(magnitude - 9.81) < threshold) return false;
    const t = now();
    if (t - lastTriggered < cooldownMs) return false;
    hits = hits.filter((stamp) => t - stamp <= windowMs);
    hits.push(t);
    if (hits.length >= hitsRequired) {
      hits = [];
      lastTriggered = t;
      return true;
    }
    return false;
  };
}

export function isEditableTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable === true
  );
}
