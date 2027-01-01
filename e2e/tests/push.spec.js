import { test, expect } from "@playwright/test";
import { login } from "./helpers.js";

test("signing out stops notifications before the session closes", async ({ page }) => {
  // The dev server has no service worker: a fake one holds the browser's subscription.
  await page.addInitScript(() => {
    const endpoint = "https://example.com/push/e2e";
    let sub = null;
    const registration = {
      pushManager: {
        getSubscription: async () => sub,
        subscribe: async ({ applicationServerKey }) =>
          (sub = {
            endpoint,
            options: { applicationServerKey },
            toJSON: () => ({ endpoint, keys: { auth: "a", p256dh: "p" } }),
            unsubscribe: async () => !(sub = null),
          }),
      },
    };
    Object.defineProperty(navigator, "serviceWorker", {
      value: { ready: Promise.resolve(registration), getRegistration: async () => registration, addEventListener() {} },
    });
    Object.defineProperty(Notification, "permission", { value: "granted" });
  });

  const calls = [];
  page.on("response", (res) => {
    const { pathname } = new URL(res.url());
    if (/\/push\/subscribe$|\/auth\/logout$/.test(pathname) && res.request().method() !== "OPTIONS")
      calls.push(`${res.request().method()} ${pathname} ${res.status()}`);
  });

  await login(page, "STD25001");
  await expect.poll(() => calls).toEqual(["POST /api/push/subscribe 201"]);
  await page.getByRole("button", { name: "Déconnexion" }).first().click();
  await expect.poll(() => calls.slice(1)).toEqual([
    "DELETE /api/push/subscribe 200",
    expect.stringMatching(/^POST \/api\/auth\/logout 20/),
  ]);
});
