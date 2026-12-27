import { test, expect } from "@playwright/test";
import { createHmac } from "node:crypto";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const API = `http://localhost:${process.env.E2E_BACKEND_PORT || "3001"}/api`;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function fromBase32(value) {
  let bits = "";
  for (const char of value) bits += BASE32.indexOf(char).toString(2).padStart(5, "0");
  const bytes = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  return Buffer.from(bytes);
}

function currentTotp(secret) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const digest = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = digest[19] & 0x0f;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1e6;
  return String(value).padStart(6, "0");
}

async function login(page, ref) {
  await page.goto("/login");
  await page.getByLabel("Référence, email ou pseudo").fill(ref);
  await page.locator('input[type="password"]').fill("password");
  await page.getByRole("button", { name: "Se connecter" }).click();
}

async function enableTwoFactor(page) {
  await expect(page).toHaveURL(/\/profile\?2fa=required/);
  const card = page.locator("#two-factor");
  await card.getByRole("button", { name: "Activer", exact: true }).click();
  await card.locator('input[type="password"]').fill("password");
  await card.getByRole("button", { name: "Continuer", exact: true }).click();

  const keyButton = card.getByRole("button", { name: "Copier la clé" });
  await expect(keyButton).toBeVisible();
  const keyText = await keyButton.innerText();
  const secret = keyText.replace(/Copier[\s\S]*$/, "").replace(/\s+/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);

  await card.locator('input[autocomplete="one-time-code"]').fill(currentTotp(secret));
  await card.getByRole("button", { name: "Activer", exact: true }).click();
  await expect(page.getByText("Gardez ces codes de secours", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "J'ai gardé mes codes" }).click();
}

test("a reporter sends a screenshot, a developer replies, and the reporter sees it", async ({
  browser,
  request,
}) => {
  test.slow(); // one long journey through the whole dev console
  const description = `E2E report ${Date.now()}`;
  const staffReply = `Réponse de l'équipe dev ${Date.now()}`;

  const reporterContext = await browser.newContext();
  const reporterPage = await reporterContext.newPage();
  await login(reporterPage, "STD25001");
  await reporterPage.waitForURL((url) => url.pathname === "/");

  await reporterPage.getByRole("button", { name: "Plus d'options" }).click();
  await reporterPage.getByRole("button", { name: "Signaler un problème" }).click();
  await expect(reporterPage).toHaveURL(/\/reports\/new$/);

  await expect(
    reporterPage.getByRole("button", { name: /Informations techniques jointes/ }),
  ).toBeVisible();
  await expect(
    reporterPage.getByText("Jamais de jeton, mot de passe ou contenu de message."),
  ).toBeVisible();
  await expect(
    reporterPage.getByText("Page", { exact: true }).locator("xpath=following-sibling::dd"),
  ).toHaveText("/");

  await reporterPage.getByLabel("Description").fill(description);
  await reporterPage.locator('input[type="file"]').setInputFiles({
    name: "capture.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await expect(reporterPage.getByAltText("Capture du signalement")).toBeVisible({
    timeout: 15000,
  });
  await reporterPage.getByRole("button", { name: "Envoyer le signalement" }).click();
  await reporterPage.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  const reportId = new URL(reporterPage.url()).pathname.split("/").pop();

  await expect(reporterPage.getByText(description, { exact: true })).toBeVisible();
  await expect(reporterPage.getByAltText("Capture du signalement")).toBeVisible();
  await expect(reporterPage.getByText("Reçu").first()).toBeVisible();

  const devContext = await browser.newContext();
  const devPage = await devContext.newPage();
  await login(devPage, "DEV001");
  await enableTwoFactor(devPage);

  await devPage.getByRole("button", { name: "Plus d'options" }).click();
  await devPage.getByRole("button", { name: "Console dev" }).click();
  await expect(devPage).toHaveURL(/\/dev\/reports$/);
  await expect(
    devPage.getByRole("button", { name: new RegExp(description) }),
  ).toBeVisible();
  await devPage.getByRole("button", { name: new RegExp(description) }).click();
  await expect(devPage).toHaveURL(new RegExp(`/dev/reports/${reportId}$`));

  await expect(
    devPage.locator("p.whitespace-pre-wrap.leading-relaxed", { hasText: description }),
  ).toBeVisible();
  await expect(devPage.getByAltText("Capture du signalement")).toBeVisible({
    timeout: 15000,
  });

  const statusSelect = devPage.getByLabel("Statut", { exact: true });
  const [statusResponse] = await Promise.all([
    devPage.waitForResponse(
      (response) =>
        response.url().includes(`/api/dev/reports/${reportId}`) &&
        response.request().method() === "PATCH",
    ),
    statusSelect.selectOption("in_progress"),
  ]);
  expect(statusResponse.status()).toBe(200);

  await devPage.getByPlaceholder("Répondre au reporter…").fill(staffReply);
  const [replyResponse] = await Promise.all([
    devPage.waitForResponse(
      (response) =>
        response.url().includes(`/api/dev/reports/${reportId}/messages`) &&
        response.request().method() === "POST",
    ),
    devPage.getByRole("button", { name: "Répondre", exact: true }).click(),
  ]);
  expect(replyResponse.status()).toBe(201);
  await expect(
    devPage.locator("p.whitespace-pre-wrap.break-words", { hasText: staffReply }),
  ).toBeVisible();

  await reporterPage.reload();
  await expect(
    reporterPage.locator("p.whitespace-pre-wrap.break-words", { hasText: staffReply }),
  ).toBeVisible();
  await expect(reporterPage.getByText("En cours").first()).toBeVisible();

  // The developer finds these actions in the audit log (#185).
  await devPage.getByRole("link", { name: "Journal d'audit" }).click();
  await expect(devPage).toHaveURL(/\/dev\/audit$/);
  await expect(devPage.getByRole("cell", { name: "Réponse à un signalement" }).first()).toBeVisible();
  await devPage.getByLabel("Action").selectOption("auth");
  await devPage.getByLabel("Faite par").fill("DEV001");
  await devPage.getByRole("button", { name: "Filtrer" }).click();
  await expect(devPage.getByRole("cell", { name: "2FA activée" }).first()).toBeVisible();
  await expect(devPage.getByRole("cell", { name: "Réponse à un signalement" })).toHaveCount(0);
  const [download] = await Promise.all([
    devPage.waitForEvent("download"),
    devPage.getByRole("button", { name: "Exporter en CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("stdhub-audit.csv");

  await devPage.getByRole("link", { name: "Sécurité" }).click();
  await devPage.getByRole("link", { name: /Nouveaux appareils/ }).click();
  await expect(devPage).toHaveURL(/action=auth\.login\.new_device$/);
  await expect(devPage.getByRole("cell", { name: "Connexion d'un nouvel appareil" }).first()).toBeVisible();

  await devPage.getByRole("link", { name: "État" }).click();
  await expect(devPage.getByText("Base de données")).toBeVisible();
  await expect(devPage.getByText("Non configuré").first()).toBeVisible();

  // A developer removes a global chat message, with a reason kept in the audit log.
  const chatMessage = `E2E moderation ${Date.now()}`;
  const sent = await request.post(`${API}/auth/login`, { data: { ref: "STD25001", password: "password" } });
  const posted = await request.post(`${API}/messages`, {
    headers: { Authorization: `Bearer ${(await sent.json()).token}` },
    data: { content: chatMessage, is_global: true },
  });
  expect(posted.status()).toBe(201);
  await devPage.getByRole("link", { name: "Modération" }).click();
  await devPage.getByRole("button", { name: "Chat global" }).click();
  const item = devPage.getByRole("listitem").filter({ hasText: chatMessage });
  await item.getByRole("button", { name: "Retirer" }).click();
  await item.getByLabel("Motif du retrait").fill("Hors sujet");
  await item.getByRole("button", { name: "Confirmer le retrait" }).click();
  await expect(item).toBeHidden();
  await devPage.getByRole("link", { name: "Historique des retraits" }).click();
  await expect(devPage.getByRole("cell", { name: /Hors sujet/ }).first()).toBeVisible();

  // Signing a member out everywhere sends them back to the login page.
  await devPage.getByRole("link", { name: "Membres" }).click();
  await devPage.getByLabel("Référence, pseudo ou email exact").fill("STD25001");
  await devPage.getByRole("button", { name: "Chercher" }).click();
  await devPage.getByRole("link", { name: /STD25001/ }).click();
  await expect(devPage.getByRole("button", { name: "Déconnecter partout" })).toBeVisible();
  await expect(devPage.getByRole("link", { name: /STD25001/ })).toBeVisible();
  await devPage.getByRole("button", { name: "Déconnecter partout" }).click();
  await devPage.getByRole("button", { name: "Déconnecter", exact: true }).last().click();
  await expect(devPage.getByText("Aucune session active.")).toBeVisible();
  await expect(reporterPage).toHaveURL(/\/login/);

  // An announcement reaches everyone, maintenance everyone but developers.
  await devPage.getByRole("link", { name: "Annonces" }).click();
  await devPage.getByLabel("Texte de l'annonce").fill("Soirée du BDE vendredi");
  await devPage.getByRole("button", { name: "Publier" }).click();
  await expect(devPage.getByRole("status").getByText("Soirée du BDE vendredi")).toBeVisible();
  await reporterPage.goto("/login");
  await expect(reporterPage.getByText("Soirée du BDE vendredi")).toBeVisible();

  await devPage.getByLabel("Message de maintenance").fill("Retour à 18 h");
  await devPage.getByRole("button", { name: "Fermer le site" }).click();
  await devPage.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(devPage.getByText("Site fermé pour maintenance : Retour à 18 h")).toBeVisible();
  await login(reporterPage, "STD25001");
  await expect(reporterPage.getByRole("heading", { name: "Maintenance en cours" })).toBeVisible();
  await expect(reporterPage.getByText("Retour à 18 h")).toBeVisible();

  await devPage.getByRole("button", { name: "Rouvrir le site" }).click();
  await devPage.getByRole("button", { name: "Retirer" }).click();
  await expect(devPage.getByRole("status").getByText("Soirée du BDE vendredi")).toBeHidden();
  await reporterPage.goto("/archives");
  await expect(reporterPage).toHaveURL(/\/archives$/);
  await expect(reporterPage.getByRole("heading", { name: "Maintenance en cours" })).toBeHidden();

  await reporterContext.close();
  await devContext.close();
});
