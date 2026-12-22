/**
 * The stored next-prompt suggestion of each session (at most one row per
 * session), with the reply it follows. A suggestion counts only while that
 * reply is still the session's latest message; the reader checks it, so a new
 * turn needs no clean-up here.
 */
import type { DoSqliteDatabase } from './database';

export interface StoredNextPrompt {
  replyId: string;
  suggestion: string;
}

export class NextPromptsStore {
  constructor(private readonly db: DoSqliteDatabase) {}

  async setup(): Promise<void> {
    await this.db.run(`CREATE TABLE IF NOT EXISTS session_next_prompts (
      session_id TEXT PRIMARY KEY,
      reply_id TEXT NOT NULL,
      suggestion TEXT NOT NULL
    )`);
  }

  async put(sessionId: string, value: StoredNextPrompt): Promise<void> {
    await this.db.run(
      `INSERT INTO session_next_prompts (session_id, reply_id, suggestion)
       VALUES (?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         reply_id = excluded.reply_id, suggestion = excluded.suggestion`,
      [sessionId, value.replyId, value.suggestion],
    );
  }

  async get(sessionId: string): Promise<StoredNextPrompt | undefined> {
    const row = await this.db.get<{ reply_id: string; suggestion: string }>(
      'SELECT reply_id, suggestion FROM session_next_prompts WHERE session_id = ?',
      [sessionId],
    );
    return row && { replyId: row.reply_id, suggestion: row.suggestion };
  }

  async forgetSession(sessionId: string): Promise<void> {
    await this.db.run('DELETE FROM session_next_prompts WHERE session_id = ?', [
      sessionId,
    ]);
  }
}
