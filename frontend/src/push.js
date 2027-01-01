import api from "./api/axios";

// Already sent to the API since this page was loaded.
let savedEndpoint = null;

export async function isSubscribedToPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return !!sub;
  } catch {
    return false;
  }
}

export async function subscribeToPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (Notification.permission === "denied") return;

  try {
    const reg = await navigator.serviceWorker.ready;

    if (Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return;
    }

    const { data } = await api.get("/push/vapid-key");
    if (!data.publicKey) return;
    const applicationServerKey = urlBase64ToUint8Array(data.publicKey);

    let sub = await reg.pushManager.getSubscription();
    const currentKey = sub?.options?.applicationServerKey;
    if (sub && !(currentKey && arrayBuffersEqual(currentKey, applicationServerKey))) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });

    // Sent even when the browser was already subscribed: the API moves it to the signed-in member.
    if (sub.endpoint === savedEndpoint) return;
    await api.post("/push/subscribe", { subscription: sub.toJSON() });
    savedEndpoint = sub.endpoint;
  } catch (err) {
    console.warn("Push subscription failed:", err?.message || err);
  }
}

function arrayBuffersEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const va = new Uint8Array(a);
  const vb = new Uint8Array(b);
  for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) return false;
  return true;
}

export async function unsubscribeFromPush() {
  if (!("serviceWorker" in navigator)) return;

  try {
    // Not `ready`, which never settles without a service worker and would block the logout.
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;

    savedEndpoint = null;
    // The browser first: it stops receiving even if the API does not answer.
    await sub.unsubscribe();
    await api.delete("/push/subscribe", { data: { endpoint: sub.endpoint } });
  } catch (err) {
    console.error("unsubscribeFromPush failed:", err);
  }
}

function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
