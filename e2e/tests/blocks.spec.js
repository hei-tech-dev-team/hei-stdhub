import { test, expect } from "@playwright/test";
import { login } from "./helpers.js";

test("a member blocks another one, who can no longer write to them", async ({ browser }) => {
  test.slow();
  const open = async (ref) => {
    const page = await (await browser.newContext()).newPage();
    await login(page, ref);
    await page.waitForURL((url) => url.pathname === "/");
    return page;
  };
  const blocker = await open("PROF001");
  await blocker.goto("/user/STD25001");
  await blocker.getByRole("button", { name: /Bloquer ce membre/ }).click();
  await blocker.getByRole("button", { name: "Bloquer", exact: true }).click();
  await expect(blocker.getByRole("button", { name: /Débloquer ce membre/ })).toBeVisible();

  const blocked = await open("STD25001");
  await blocked.goto("/user/PROF001");
  await blocked.getByRole("link", { name: /Envoyer un message/ }).click();
  const input = blocked.getByPlaceholder("Écrire un message...");
  const text = `Message bloqué ${Date.now()}`;
  await input.fill(text);
  await input.press("Enter");
  await expect(blocked.getByText("Vous ne pouvez pas contacter ce membre.")).toBeVisible();
  await expect(input).toHaveValue(text);

  await blocker.reload();
  await blocker.getByRole("button", { name: /Débloquer ce membre/ }).click();
  await expect(blocker.getByRole("button", { name: /Bloquer ce membre/ })).toBeVisible();

  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(blocked.getByText(text).last()).toBeVisible();
});
