import { expect } from "@playwright/test";
import { createHmac } from "node:crypto";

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

export async function login(page, ref) {
  await page.goto("/login");
  await page.getByLabel("Référence, email ou pseudo").fill(ref);
  await page.locator('input[type="password"]').fill("password");
  await page.getByRole("button", { name: "Se connecter" }).click();
}

export async function enableTwoFactor(page) {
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
