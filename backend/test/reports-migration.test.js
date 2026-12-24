const fs = require("fs");
const path = require("path");
const chai = require("chai");
const { describe, it } = require("mocha");
const db = require("../db");

const { expect } = chai;

const MIGRATIONS = path.resolve(__dirname, "..", "db", "migrations");
const ADDITIVE = fs.readFileSync(path.join(MIGRATIONS, "186-signal-to-dev.sql"), "utf8");
const CLEANUP = fs.readFileSync(path.join(MIGRATIONS, "186-drop-legacy-reports.sql"), "utf8");

describe("Reports migration (#186)", function () {
  this.timeout(30000);

  it("copies bug reports and support tickets into the unified tables, then drops legacy tables", async () => {
    const schema = `legacy_186_${process.pid}`;
    const client = await db.pool.connect();
    const bugId = "01940000-0000-7000-8000-000000000186";
    const ticketId = "01940000-0000-7000-8000-000000000187";
    const userId = "01940000-0000-7000-8000-000000000188";
    const devId = "01940000-0000-7000-8000-000000000189";

    try {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}`);
      await client.query(`
        CREATE FUNCTION fn_set_updated_at() RETURNS TRIGGER AS $$
        BEGIN
          NEW.updated_at = NOW();
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TABLE users (id UUID PRIMARY KEY, role VARCHAR(20));
        CREATE TABLE bug_reports (
          id UUID PRIMARY KEY, reporter_id UUID, title TEXT, description TEXT,
          page VARCHAR(255), severity VARCHAR(20), status VARCHAR(20),
          created_at TIMESTAMPTZ, resolved_at TIMESTAMPTZ
        );
        CREATE TABLE support_tickets (
          id UUID PRIMARY KEY, reporter_id UUID, title TEXT, description TEXT,
          page VARCHAR(255), status VARCHAR(20), created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ
        );
        CREATE TABLE support_ticket_responses (
          id UUID PRIMARY KEY, ticket_id UUID, user_id UUID, response TEXT, created_at TIMESTAMPTZ
        );
      `);
      await client.query("INSERT INTO users (id, role) VALUES ($1, 'student'), ($2, 'developer')", [
        userId,
        devId,
      ]);
      await client.query(
        `INSERT INTO bug_reports VALUES
          ($1, $2, 'encrypted-title', 'encrypted-bug', '/archives', 'critical', 'resolved',
           '2025-01-01T10:00:00Z', '2025-01-02T10:00:00Z')`,
        [bugId, userId],
      );
      await client.query(
        `INSERT INTO support_tickets VALUES
          ($1, $2, 'encrypted-ticket-title', 'encrypted-ticket', '/chat', 'in_progress',
           '2025-02-01T10:00:00Z', '2025-02-03T10:00:00Z')`,
        [ticketId, userId],
      );
      await client.query(
        `INSERT INTO support_ticket_responses VALUES
          ($1, $2, $3, 'encrypted-response', '2025-02-02T10:00:00Z')`,
        ["01940000-0000-7000-8000-000000000190", ticketId, devId],
      );

      await client.query(ADDITIVE);

      const reports = await client.query(
        `SELECT id, category, title, description, context, status, priority, origin, updated_at, resolved_at
         FROM reports ORDER BY id`,
      );
      expect(reports.rows).to.have.length(2);
      const bug = reports.rows.find((row) => row.id === bugId);
      const ticket = reports.rows.find((row) => row.id === ticketId);
      expect(bug.category).to.equal("bug");
      expect(bug.title).to.equal("encrypted-title");
      expect(bug.description).to.equal("encrypted-bug");
      expect(bug.context).to.deep.equal({ route: "/archives" });
      expect(bug.status).to.equal("resolved");
      expect(bug.priority).to.equal("urgent");
      expect(bug.origin).to.equal("bug_report");
      expect(bug.resolved_at).to.not.equal(null);
      expect(ticket.category).to.equal("other");
      expect(ticket.title).to.equal("encrypted-ticket-title");
      expect(ticket.description).to.equal("encrypted-ticket");
      expect(ticket.context).to.deep.equal({ route: "/chat" });
      expect(ticket.status).to.equal("in_progress");
      expect(ticket.priority).to.equal("normal");
      expect(ticket.origin).to.equal("support_ticket");

      const messages = await client.query(
        "SELECT report_id, author_id, author_side, author_role, body FROM report_messages",
      );
      expect(messages.rows).to.have.length(1);
      expect(messages.rows[0]).to.deep.equal({
        report_id: ticketId,
        author_id: devId,
        author_side: "staff",
        author_role: "developer",
        body: "encrypted-response",
      });

      const events = await client.query(
        "SELECT report_id, type, from_status, to_status FROM report_events ORDER BY report_id, type",
      );
      expect(events.rows.filter((e) => e.report_id === bugId).map((e) => e.type)).to.deep.equal([
        "created",
        "status_changed",
      ]);
      expect(events.rows.find((e) => e.report_id === ticketId && e.type === "status_changed")).to.include({
        from_status: "received",
        to_status: "in_progress",
      });

      await client.query(CLEANUP);
      const legacy = await client.query(
        "SELECT to_regclass('bug_reports') AS bug, to_regclass('support_tickets') AS ticket, to_regclass('reports') AS report",
      );
      expect(legacy.rows[0]).to.deep.equal({ bug: null, ticket: null, report: "reports" });
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      await client.query("SET search_path TO public");
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      client.release();
    }
  });
});
