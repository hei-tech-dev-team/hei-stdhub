const { expect } = require("chai");
const { sendPasswordResetEmail } = require("../services/mailer");

const MAIL_ENV = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "EMAIL_HOST", "EMAIL_USER", "EMAIL_PASS", "RESEND_API_KEY", "NODE_ENV"];

describe("MAILER — logs (#142)", () => {
  const saved = {};
  const original = { fetch: global.fetch, info: console.info, error: console.error };
  let logs;

  beforeEach(() => {
    for (const name of MAIL_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    logs = "";
    console.info = console.error = (...args) => { logs += `${args.join(" ")}\n`; };
  });

  afterEach(() => {
    for (const name of MAIL_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    Object.assign(console, { info: original.info, error: original.error });
    global.fetch = original.fetch;
  });

  const send = () => sendPasswordResetEmail({ user: { email: "hei.lova@gmail.com" }, token: "secret-token" });

  it("never logs the reset link or the address in production", async () => {
    process.env.NODE_ENV = "production";
    await send();
    expect(logs).to.not.be.empty;
    expect(logs).to.not.include("secret-token");
    expect(logs).to.not.include("hei.lova");
  });

  it("hides the address a provider repeats in its error", async () => {
    process.env.NODE_ENV = "production";
    process.env.RESEND_API_KEY = "re_test";
    global.fetch = async () => new Response("cannot send to hei.lova@gmail.com", { status: 403 });
    await send();
    expect(logs).to.include("403");
    expect(logs).to.not.include("hei.lova");
  });

  it("prints the link in development, where no mailbox is configured", async () => {
    process.env.NODE_ENV = "development";
    await send();
    expect(logs).to.include("secret-token");
  });
});
