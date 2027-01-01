import { test, expect } from "@playwright/test";
import { login } from "./helpers.js";

const INPUT = "Écrire un message...";

test("the chat stays live after the session token expires", async ({ browser }) => {
  test.slow();
  const open = async (ref, prepare) => {
    const page = await (await browser.newContext()).newPage();
    await prepare?.(page);
    await login(page, ref);
    await page.waitForURL((url) => url.pathname === "/");
    return page;
  };
  const send = async (page, text) => {
    await page.getByPlaceholder(INPUT).fill(text);
    await page.getByPlaceholder(INPUT).press("Enter");
  };

  const sockets = [];
  const reader = await open("STD25001", (page) =>
    page.routeWebSocket(/socket\.io/, (ws) => {
      ws.connectToServer();
      sockets.push(ws);
    }));
  const writer = await open("PROF001");

  // The member is not in the loaded contacts: the button must still open their conversation.
  await reader.route("**/api/messages/contacts*", (route) => route.fulfill({ json: { users: [], total: 0 } }));
  await reader.goto("/user/PROF001");
  await reader.getByRole("link", { name: /Envoyer un message/ }).click();
  await writer.goto("/user/STD25001");
  await writer.getByRole("link", { name: /Envoyer un message/ }).click();

  for (const [page, name] of [[reader, /PROFTEST/], [writer, /2spicy4uwu/]]) {
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByRole("heading", { level: 3, name })).toBeVisible();
  }

  const before = `avant ${Date.now()}`;
  await send(writer, before);
  await expect(reader.getByText(before).last()).toBeVisible();

  // What the server sends when the access token expires (backend/server.js).
  const count = sockets.length;
  sockets.at(-1).send('42["auth:expired"]');
  sockets.at(-1).send("41");
  await expect.poll(() => sockets.length).toBeGreaterThan(count);

  const after = `après ${Date.now()}`;
  await send(writer, after);
  await expect(reader.getByText(after).last()).toBeVisible();

  // A draft stays in its conversation.
  await reader.getByPlaceholder(INPUT).fill("brouillon privé");
  await reader.getByText("Chat global").first().click();
  await expect(reader.getByPlaceholder(INPUT)).toHaveValue("");
});
