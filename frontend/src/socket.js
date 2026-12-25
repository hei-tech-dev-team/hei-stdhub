import { io } from "socket.io-client";
import { getAccessToken } from "./api/tokenStore";

const SOCKET_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

let socket = null;
let connectionPromise = null;
let authRetry = false;
let listeners = new Set();
const MAX_RECONNECT_ATTEMPTS = 15;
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

export const getSocket = async () => {
  if (socket?.connected) return socket;
  if (connectionPromise) return connectionPromise;

  const token = getAccessToken();
  if (!token) throw new Error("No auth token available");

  socket = io(SOCKET_URL, {
    transports: ["websocket", "polling"],
    auth: { token },
    reconnection: true,
    reconnectionDelay: BASE_RECONNECT_DELAY,
    reconnectionDelayMax: MAX_RECONNECT_DELAY,
    reconnectionAttempts: MAX_RECONNECT_ATTEMPTS,
    timeout: 15000,
    autoConnect: true,
  });

  socket.on("connect", () => {
    authRetry = false;
    connectionPromise = null;
    notifyListeners("connected", { socketId: socket.id });
  });

  socket.on("disconnect", (reason) => {
    notifyListeners("disconnected", { reason });
  });

  socket.on("reconnect_attempt", (attempt) => {
    notifyListeners("reconnecting", { attempt, max: MAX_RECONNECT_ATTEMPTS });
  });

  socket.on("reconnect", (attempt) => {
    notifyListeners("reconnected", { attempt });
  });

  socket.on("reconnect_failed", () => {
    notifyListeners("reconnect_failed");
  });

  socket.on("connect_error", async (err) => {
    if (!authRetry && /Token invalide|Token manquant/.test(err.message)) {
      authRetry = true;
      try {
        const { refreshAccessToken } = await import("./api/session");
        await refreshAccessToken();
        socket.auth.token = getAccessToken();
        socket.connect();
        return;
      } catch {}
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
      await refreshSocket();
    } catch {
      window.dispatchEvent(
        new CustomEvent("auth:session-revoked", {
          detail: { reason: "expired" },
        }),
      );
      disconnectSocket();
    }
  });

  connectionPromise = new Promise((resolve, reject) => {
    socket.on("connect", () => {
      connectionPromise = null;
      resolve(socket);
    });
    socket.on("connect_error", (err) => {
      connectionPromise = null;
      console.error("Socket connection error:", err);
      reject(err);
    });
    setTimeout(() => {
      if (!socket?.connected) {
        connectionPromise = null;
        reject(new Error("Socket connection timeout"));
      }
    }, 15000);
  });

  return connectionPromise;
};

export const disconnectSocket = () => {
  if (socket) {
    notifyListeners("disconnected");
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    connectionPromise = null;
  }
};

export const refreshSocket = async () => {
  disconnectSocket();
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
