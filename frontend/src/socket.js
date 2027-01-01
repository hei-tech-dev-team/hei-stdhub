import { io } from "socket.io-client";
import { getAccessToken } from "./api/tokenStore";

const SOCKET_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

let socket = null;
let authRetry = false;
let listeners = new Set();
const BASE_RECONNECT_DELAY = 1000;
const MAX_RECONNECT_DELAY = 30000;

const notifyListeners = (state, details = {}) => {
  listeners.forEach((fn) => fn(state, details));
};

export const onConnectionChange = (fn) => {
  listeners.add(fn);
  if (socket) {
    fn(socket.connected ? "connected" : "disconnected", {
      connected: socket.connected,
    });
  }
  return () => listeners.delete(fn);
};

// One socket for the whole session: pages add their listeners to it, so a reconnection must keep it.
export const getSocket = async () => {
  if (socket) {
    if (!socket.active) socket.connect();
    return socket;
  }

  if (!getAccessToken()) throw new Error("No auth token available");

  socket = io(SOCKET_URL, {
    transports: ["websocket", "polling"],
    auth: (send) => send({ token: getAccessToken() }),
    reconnectionDelay: BASE_RECONNECT_DELAY,
    reconnectionDelayMax: MAX_RECONNECT_DELAY,
    timeout: 15000,
  });

  socket.on("connect", () => {
    authRetry = false;
    notifyListeners("connected", { socketId: socket.id });
  });

  socket.on("disconnect", (reason) => {
    notifyListeners("disconnected", { reason });
  });

  socket.on("connect_error", async (err) => {
    if (!authRetry && /Token invalide|Token manquant/.test(err.message)) {
      authRetry = true;
      try {
        const { refreshAccessToken } = await import("./api/session");
        await refreshAccessToken();
        socket.connect();
        return;
      } catch {
        authRetry = false;
      }
    }
    notifyListeners("connect_error", { error: err.message });
  });

  socket.on("site:notices", (notices) => {
    window.dispatchEvent(new CustomEvent("site:notices", { detail: notices }));
  });

  socket.on("session:revoked", (payload) => {
    notifyListeners("revoked", payload || {});
    window.dispatchEvent(
      new CustomEvent("auth:session-revoked", { detail: payload || {} }),
    );
    disconnectSocket();
  });

  socket.on("auth:expired", async () => {
    try {
      const { refreshAccessToken } = await import("./api/session");
      await refreshAccessToken();
    } catch (err) {
      // A network failure does not end the session: reconnecting tries the refresh again.
      if ([401, 403].includes(err.response?.status)) {
        window.dispatchEvent(
          new CustomEvent("auth:session-revoked", {
            detail: { reason: "expired" },
          }),
        );
        disconnectSocket();
        return;
      }
    }
    await refreshSocket().catch(() => {});
  });

  return socket;
};

export const disconnectSocket = () => {
  if (socket) {
    notifyListeners("disconnected");
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
};

export const refreshSocket = async () => {
  socket?.disconnect();
  return getSocket();
};

// Try reconnecting when browser comes back online
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (!socket?.connected) {
      refreshSocket().catch(() => {});
    }
  });
}
