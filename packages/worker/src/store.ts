// Session storage in D1. A save writes the new state and its audit events in one transaction.
import type { AuditEvent, SessionState } from "@soc/core";
import type { D1Database } from "./d1";

export class ConflictError extends Error {}

export class Store {
  constructor(private readonly db: D1Database) {}

  async create(state: SessionState, now: string): Promise<void> {
    await this.db
      .prepare("INSERT INTO sessions (id, created_at, updated_at, version, write_id, state) VALUES (?, ?, ?, 1, '', ?)")
      .bind(state.sessionId, now, now, JSON.stringify(state))
      .run();
  }

  async load(sessionId: string): Promise<{ state: SessionState; version: number } | null> {
    const row = await this.db
      .prepare("SELECT state, version FROM sessions WHERE id = ?")
      .bind(sessionId)
      .first<{ state: string; version: number }>();
    return row && { state: JSON.parse(row.state) as SessionState, version: row.version };
  }

  /** Saves only if nobody saved since `version` was loaded; the audit rows are written only with that save. */
  async save(state: SessionState, version: number, events: AuditEvent[], now: string): Promise<void> {
    const writeId = crypto.randomUUID();
    const results = await this.db.batch([
      this.db
        .prepare("UPDATE sessions SET state = ?, version = version + 1, write_id = ?, updated_at = ? WHERE id = ? AND version = ?")
        .bind(JSON.stringify(state), writeId, now, state.sessionId, version),
      ...events.map((event) =>
        this.db
          .prepare(
            "INSERT INTO audit_events (session_id, seq, incident_id, event) " +
              "SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ? AND write_id = ?)",
          )
          .bind(state.sessionId, Number(event.id.slice(3)), event.incidentId, JSON.stringify(event), state.sessionId, writeId),
      ),
    ]);
    if (results[0]?.meta.changes !== 1) throw new ConflictError("The session was changed by another request");
  }

  async audit(sessionId: string, incidentId?: string): Promise<AuditEvent[]> {
    const { results } = await (incidentId
      ? this.db
          .prepare("SELECT event FROM audit_events WHERE session_id = ? AND incident_id IN (?, '*') ORDER BY seq")
          .bind(sessionId, incidentId)
      : this.db.prepare("SELECT event FROM audit_events WHERE session_id = ? ORDER BY seq").bind(sessionId)
    ).all<{ event: string }>();
    return results.map((r) => JSON.parse(r.event) as AuditEvent);
  }

  async deleteCreatedBefore(cutoff: string): Promise<number> {
    const [, sessions] = await this.db.batch([
      this.db
        .prepare("DELETE FROM audit_events WHERE session_id IN (SELECT id FROM sessions WHERE created_at < ?)")
        .bind(cutoff),
      this.db.prepare("DELETE FROM sessions WHERE created_at < ?").bind(cutoff),
    ]);
    return sessions?.meta.changes ?? 0;
  }
}
