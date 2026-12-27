import axios from "axios";
import { getAccessToken } from "./tokenStore";
import { refreshAccessToken, clearAuth } from "./session";
import { requestStepUp } from "./stepUp";
import { recordLastErrorId } from "../utils/lastError";

const getApiBaseUrl = () => {
  const configuredUrl = import.meta.env.VITE_API_URL || "http://localhost:3001";
  return configuredUrl.replace(/\/+$/, "").replace(/\/api$/, "") + "/api";
};

const api = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 90000,
});

const SLOW_REQUEST_DELAY = 4000;
const RETRYABLE_STATUS = [502, 503, 504];
const MAX_RETRIES = 3;
const RETRY_DELAY = 5000;

let slowCount = 0;

const notifySlowCount = () => {
  window.dispatchEvent(new CustomEvent("api:slow", { detail: { count: slowCount } }));
}

const markSlow = (config) => {
  if (config.__isSlow) return;
  config.__isSlow = true;
  slowCount++;
  notifySlowCount();
}

const finishRequest = (config) => {
  if (!config) return;
  clearTimeout(config.__slowTimer);
  if (config.__isSlow) {
    config.__isSlow = false;
    slowCount--;
    notifySlowCount();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;

  clearTimeout(config.__slowTimer);
  if (!config.__isSlow) {
    config.__slowTimer = setTimeout(() => markSlow(config), SLOW_REQUEST_DELAY);
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    finishRequest(res.config);
    return res;
  },
  async (err) => {
    const config = err.config;
    const status = err.response?.status;
    if (status >= 400) recordLastErrorId(err.response?.headers);
    // Maintenance mode: App shows the page (useSiteNotices), no retry and no redirect.
    if (err.response?.data?.code === "MAINTENANCE") {
      finishRequest(config);
      window.dispatchEvent(new CustomEvent("site:notices"));
      return Promise.reject(err);
    }
    const isNetwordError = !err.response && err.code !== "ERR_NETWORK";

    const canRetry =
      config &&
      config.method === "get" &&
      (RETRYABLE_STATUS.includes(status) || isNetwordError) &&
      (config.__retryCount || 0) < MAX_RETRIES;

    if (canRetry) {
      config.__retryCount = (config.__retryCount || 0) + 1;
      markSlow(config);
      await sleep(RETRY_DELAY);
      return api.request(config);
    }

    finishRequest(config);

    const url = config?.url || "";
    const isAuthRoute =
      url.includes("/auth/login") ||
      url.includes("/auth/password") ||
      url.includes("/auth/forgot-password") ||
      url.includes("/auth/reset-password") ||
      url.includes("/auth/register") ||
      url.includes("/auth/verify-invite");

    // Accounts created by an admin must replace their one-time password first.
    if (
      status === 403 &&
      err.response?.data?.code === "PASSWORD_CHANGE_REQUIRED" &&
      window.location.pathname !== "/profile"
    ) {
      window.location.href = "/profile?password=required";
    }

    // Admins and developers must turn on their second factor first (#181).
    if (
      status === 403 &&
      err.response?.data?.code === "TWO_FACTOR_REQUIRED" &&
      window.location.pathname !== "/profile"
    ) {
      window.location.href = "/profile?2fa=required";
    }

    // Sensitive action: ask for a fresh 2FA code, then send it again (#131).
    if (status === 403 && err.response?.data?.code === "STEP_UP_REQUIRED" && !config.__stepUp) {
      config.__stepUp = true;
      if (await requestStepUp()) return api.request(config);
    }

    if (status === 401 && !isAuthRoute && !config?.__authRetried) {
      config.__authRetried = true;
      try {
        const data = await refreshAccessToken();
        config.headers = config.headers || {};
        config.headers.Authorization = `Bearer ${data.token}`;
        return api.request(config);
      } catch {
        clearAuth();
        window.dispatchEvent(
          new CustomEvent("auth:session-revoked", {
            detail: { reason: "expired" },
          }),
        );
        if (window.location.pathname !== "/login") {
          window.location.href = "/login";
        }
        return Promise.reject(err);
      }
    }

    if (err.response?.status === 503) {
      window.location.href = "/maintenance";
    } else if (err.response?.status === 418) {
      window.location.href = "/teapot";
    } else if (err.response?.status >= 500) {
      window.location.href = "/server-error";
    }

    if (err.code === "ECONNABORTED" && !err.response) {
      err.userMessage = "Le serveur met trop de temps à répondre, réessayez dans un instant";
    }

    return Promise.reject(err);
  },
);

export default api;
