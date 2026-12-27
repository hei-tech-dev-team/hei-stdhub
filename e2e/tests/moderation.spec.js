import { test, expect } from "@playwright/test";
import { login, enableTwoFactor } from "./helpers.js";

const API = `http://localhost:${process.env.E2E_BACKEND_PORT || "3001"}/api`;

test("a member reports a post, a message and a member, and an admin handles them", async ({ browser, request }) => {
  test.slow();
  const stamp = Date.now();
  const session = await (await request.post(`${API}/auth/login`, { data: { ref: "STD25001", password: "password" } })).json();
  const headers = { Authorization: `Bearer ${session.token}` };
  const post = `Publication signalée ${stamp}`;
  const message = `Message signalé ${stamp}`;
  // The feed takes multipart forms.
  expect((await request.post(`${API}/posts`, { headers, multipart: { type: "post", content: post } })).status()).toBe(201);
  expect((await request.post(`${API}/messages`, { headers, data: { content: message, is_global: true } })).status()).toBe(201);

  const member = await (await browser.newContext()).newPage();
  await login(member, "PROF001");
  await member.waitForURL((url) => url.pathname === "/");
  const send = async (reason) => {
    const dialog = member.getByRole("dialog");
    await dialog.getByLabel("Motif").fill(reason);
    await dialog.getByRole("button", { name: "Signaler" }).click();
    await expect(dialog.getByText("Signalement envoyé")).toBeVisible();
    await dialog.getByRole("button", { name: "Fermer" }).click();
  };

  await member.goto("/");
  await expect(member.getByText(post)).toBeVisible();
  await member.getByRole("button", { name: "Actions sur la publication" }).first().click();
  await member.getByRole("button", { name: "Signaler", exact: true }).click();
  await send("Insultes");

  await member.goto("/chat");
  await member.getByText(message).last().hover();
  await member.getByTitle("Signaler").last().click();
  await send("Hors sujet");

  await member.goto("/user/STD25001");
  await member.getByRole("button", { name: /Signaler ce membre/ }).click();
  await send("Harcèlement");

  const admin = await (await browser.newContext()).newPage();
  await login(admin, "ADMIN001");
  await enableTwoFactor(admin);
  await admin.goto("/admin?tab=reports");
  const item = (text) => admin.getByRole("listitem").filter({ hasText: text }).filter({ has: admin.getByRole("button") });

  await item(post).getByRole("button", { name: "Retirer le contenu" }).click();
  await admin.getByRole("button", { name: "Retirer", exact: true }).click();
  await expect(item(post)).toHaveCount(0);

  await expect(item(message)).toContainText("PROF001 : Hors sujet");
  await item(message).getByRole("button", { name: "Classer sans suite" }).click();
  await expect(item(message)).toHaveCount(0);

  // Not suspended here: the next journey signs in as this student.
  await item("Harcèlement").getByRole("button", { name: "Classer sans suite" }).click();
  await expect(admin.getByText("Aucun signalement à traiter.")).toBeVisible();

  await member.goto("/");
  await expect(member.getByRole("button", { name: "Actions sur la publication" }).or(member.getByText("Aucun")).first()).toBeVisible();
  await expect(member.getByText(post)).toHaveCount(0);
  await member.goto("/chat");
  await expect(member.getByText(message).last()).toBeVisible();
});
