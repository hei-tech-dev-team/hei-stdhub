import { defineConfig, devices } from "@playwright/test";
import { E2E_ENV, ROOT } from "./env.js";

// Ports can be overridden locally when the defaults are already in use.
const backendPort = process.env.E2E_BACKEND_PORT || "3001";
const frontendPort = process.env.E2E_FRONTEND_PORT || "5173";
const frontendUrl = `http://localhost:${frontendPort}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [["html", { open: "never" }], ["list"]]
    : "list",
  globalSetup: "./global-setup.js",
  use: {
    baseURL: frontendUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "node backend/server.js",
      cwd: ROOT,
      url: `http://localhost:${backendPort}/api/health`,
      env: {
        ...E2E_ENV,
        PORT: backendPort,
        NODE_ENV: "test",
        CLIENT_URL: frontendUrl,
      },
      timeout: 120000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: `npm --prefix frontend run dev -- --host localhost --port ${frontendPort} --bypass-lock`,
      cwd: ROOT,
      url: frontendUrl,
      env: {
        ...E2E_ENV,
        NODE_ENV: "development",
        VITE_API_URL: `http://localhost:${backendPort}`,
      },
      timeout: 120000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});
