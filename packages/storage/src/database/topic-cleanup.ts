import type { DatabaseSync } from "node:sqlite";
import { IdSchema } from "@pibot/protocol-base";
import type { CleanupManifest } from "./cleanup.ts";
import { transaction } from "./transactions.ts";

function stringValues(rows: Record<string, unknown>[], key: string): string[] {
  return [...new Set(rows.map((row) => String(row[key])).filter(Boolean))];
}

function collectScope(db: DatabaseSync, botId: string, topicId: string) {
  // Include internal task conversations spawned from this topic so no orphan rows or files remain.
  const convIds = stringValues(
    db
      .prepare(
        `WITH RECURSIVE scope(id) AS (
           SELECT ?
           UNION
           SELECT t.internal_conversation_id
           FROM task_instances t
           JOIN scope s ON t.source_conversation_id = s.id
           WHERE t.bot_id = ?
         )
         SELECT id FROM scope`,
      )
      .all(topicId, botId),
    "id",
  );
  const convJson = JSON.stringify(convIds);
  const msgIds = stringValues(
    db
      .prepare("SELECT id FROM messages WHERE conversation_id IN (SELECT value FROM json_each(?))")
      .all(convJson),
    "id",
  );
  const msgJson = JSON.stringify(msgIds);
  const runIds = stringValues(
    db
      .prepare("SELECT id FROM runs WHERE conversation_id IN (SELECT value FROM json_each(?))")
      .all(convJson),
    "id",
  );
  const runJson = JSON.stringify(runIds);
  const approvalIds = stringValues(
    db
      .prepare(
        `SELECT id FROM approvals
         WHERE conversation_id IN (SELECT value FROM json_each(?))
            OR message_id IN (SELECT value FROM json_each(?))
            OR run_id IN (SELECT value FROM json_each(?))`,
      )
      .all(convJson, msgJson, runJson),
    "id",
  );
  const approvalJson = JSON.stringify(approvalIds);
  return { convIds, convJson, msgIds, msgJson, runIds, runJson, approvalIds, approvalJson };
}

function assertScopeIdle(db: DatabaseSync, convJson: string, approvalJson: string) {
  if (
    db
      .prepare(
        `SELECT 1 FROM approvals
         WHERE status = 'pending' AND id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(approvalJson)
  )
    throw new TypeError("Cancel pending approvals before deletion");
  if (
    db
      .prepare(
        `SELECT 1 FROM runs
         WHERE conversation_id IN (SELECT value FROM json_each(?))
           AND status IN ('queued','running','waiting') LIMIT 1`,
      )
      .get(convJson) ||
    db
      .prepare(
        `SELECT 1 FROM task_instances
         WHERE source_conversation_id IN (SELECT value FROM json_each(?))
           AND status IN ('queued','running','stopping') LIMIT 1`,
      )
      .get(convJson)
  )
    throw new TypeError("topic_delete_busy");
}

function collectAttachmentsForDeletion(
  db: DatabaseSync,
  msgJson: string,
): CleanupManifest["attachments"] {
  const rows = db
    .prepare(
      `SELECT a.id, a.path, a.text_path AS textPath,
              COALESCE(a.owner_bot_id, m.bot_id, c.bot_id) AS botId
       FROM attachments a
       JOIN messages m ON m.id = a.message_id
       JOIN conversations c ON c.id = m.conversation_id
       WHERE a.message_id IN (SELECT value FROM json_each(?))`,
    )
    .all(msgJson);
  const unshared: CleanupManifest["attachments"] = [];
  const findShared = db.prepare(
    `SELECT message_id FROM message_attachment_links
     WHERE attachment_id = ?
       AND message_id NOT IN (SELECT value FROM json_each(?))
     LIMIT 1`,
  );
  const transferOwner = db.prepare("UPDATE attachments SET message_id = ? WHERE id = ?");
  const dropTransferredLink = db.prepare(
    "DELETE FROM message_attachment_links WHERE attachment_id = ? AND message_id = ?",
  );
  for (const row of rows) {
    const id = String(row.id);
    const other = findShared.get(id, msgJson);
    if (other) {
      // A forwarded message in another surviving topic still links to this physical copy.
      const nextOwner = String(other.message_id);
      transferOwner.run(nextOwner, id);
      dropTransferredLink.run(id, nextOwner);
      continue;
    }
    unshared.push({
      id,
      botId: String(row.botId),
      path: String(row.path),
      textPath: row.textPath === null ? null : String(row.textPath),
    });
  }
  return unshared;
}

function collectCandidateSessions(
  db: DatabaseSync,
  convJson: string,
  msgJson: string,
  runJson: string,
): string[] {
  return stringValues(
    db
      .prepare(
        `SELECT pi_session_file AS file FROM conversations
           WHERE id IN (SELECT value FROM json_each(?)) AND pi_session_file IS NOT NULL
         UNION SELECT pi_session_file AS file FROM bot_sessions
           WHERE conversation_id IN (SELECT value FROM json_each(?))
         UNION SELECT session_file AS file FROM runs
           WHERE id IN (SELECT value FROM json_each(?)) AND session_file IS NOT NULL
         UNION SELECT session_file AS file FROM routine_runs
           WHERE (conversation_id IN (SELECT value FROM json_each(?))
                  OR run_id IN (SELECT value FROM json_each(?)))
             AND session_file IS NOT NULL
         UNION SELECT session_file AS file FROM conversation_retry_boundaries
           WHERE message_id IN (SELECT value FROM json_each(?))`,
      )
      .all(convJson, convJson, runJson, convJson, runJson, msgJson),
    "file",
  );
}

function deleteExternalRefs(
  db: DatabaseSync,
  botId: string,
  convIds: string[],
  convJson: string,
  msgJson: string,
  runJson: string,
  approvalJson: string,
) {
  // Channel bindings / routes (`channel_guest_topics` cascades on conversations delete).
  db.prepare(
    `DELETE FROM channel_approval_cards
     WHERE pibot_conversation_id IN (SELECT value FROM json_each(?))
        OR approval_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, approvalJson);
  db.prepare(
    "DELETE FROM channel_threads WHERE pibot_conversation_id IN (SELECT value FROM json_each(?))",
  ).run(convJson);
  db.prepare(
    `DELETE FROM channel_reply_routes
     WHERE user_message_id IN (SELECT value FROM json_each(?))
        OR root_run_id IN (SELECT value FROM json_each(?))`,
  ).run(msgJson, runJson);
  db.prepare(
    `DELETE FROM channel_messages
     WHERE pibot_conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);

  // Remote offline topic/item mappings.
  db.prepare(
    `DELETE FROM remote_offline_items
     WHERE EXISTS (
       SELECT 1 FROM remote_offline_topics t
       WHERE t.device_id = remote_offline_items.device_id
         AND t.local_topic_id = remote_offline_items.local_topic_id
         AND t.conversation_id IN (SELECT value FROM json_each(?))
     )`,
  ).run(convJson);
  db.prepare(
    "DELETE FROM remote_offline_topics WHERE conversation_id IN (SELECT value FROM json_each(?))",
  ).run(convJson);

  // Deleted routines may still point to this topic or its runs (`routine_runs.run_id` is NO ACTION).
  db.prepare(
    `UPDATE routines SET topic_conversation_id = NULL
     WHERE topic_conversation_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NOT NULL`,
  ).run(convJson);
  db.prepare(
    `UPDATE routine_runs
     SET run_id = NULL, conversation_id = NULL, trigger_message_id = NULL,
         session_file = NULL, wait_checkpoint = NULL
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);

  // Clear target pointers on Pi dispatches that targeted this topic.
  db.prepare(
    `UPDATE pi_dispatches SET target_conversation_id = NULL, target_run_id = NULL
     WHERE target_conversation_id IN (SELECT value FROM json_each(?))
        OR target_run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);

  // File restore tables use NO ACTION FKs into file_checkpoints / file_checkpoint_items.
  db.prepare(
    `DELETE FROM file_restore_items
     WHERE restore_id IN (
       SELECT id FROM file_restore_operations
       WHERE checkpoint_id IN (
         SELECT id FROM file_checkpoints WHERE run_id IN (SELECT value FROM json_each(?))
       )
     )`,
  ).run(runJson);
  db.prepare(
    `DELETE FROM file_restore_operations
     WHERE checkpoint_id IN (
       SELECT id FROM file_checkpoints WHERE run_id IN (SELECT value FROM json_each(?))
     )`,
  ).run(runJson);

  // Break the mutual FK between tool_calls and approvals before deleting both.
  db.prepare(
    "UPDATE tool_calls SET approval_id = NULL WHERE message_id IN (SELECT value FROM json_each(?))",
  ).run(msgJson);
  db.prepare("DELETE FROM approvals WHERE id IN (SELECT value FROM json_each(?))").run(
    approvalJson,
  );
  db.prepare("DELETE FROM tool_calls WHERE message_id IN (SELECT value FROM json_each(?))").run(
    msgJson,
  );

  // Bot memories survive topic deletion; only clear message back-references and extraction jobs.
  db.prepare(
    `UPDATE scoped_memories SET source_message_id = NULL
     WHERE source_message_id IN (SELECT value FROM json_each(?))`,
  ).run(msgJson);
  db.prepare(
    `UPDATE scoped_memory_proposals SET message_id = NULL
     WHERE message_id IN (SELECT value FROM json_each(?))`,
  ).run(msgJson);
  db.prepare(
    "DELETE FROM memory_extractions WHERE conversation_id IN (SELECT value FROM json_each(?))",
  ).run(convJson);

  // Non-FK run, review, background, retry, office and managed-worktree scope tables.
  db.prepare(
    `DELETE FROM office_render_checks
     WHERE message_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(msgJson, runJson);
  db.prepare(
    `DELETE FROM background_commands
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);
  db.prepare("DELETE FROM computer_steps WHERE run_id IN (SELECT value FROM json_each(?))").run(
    runJson,
  );
  db.prepare(
    `DELETE FROM continuation_intents
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))
        OR root_run_id IN (SELECT value FROM json_each(?))
        OR dispatched_run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson, runJson, runJson);
  db.prepare(
    "DELETE FROM continuation_ledgers WHERE root_run_id IN (SELECT value FROM json_each(?))",
  ).run(runJson);
  db.prepare(
    `DELETE FROM conversation_retries
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR source_conversation_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, convJson);
  db.prepare(
    `DELETE FROM review_findings
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);
  db.prepare(
    `DELETE FROM review_runs
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);
  db.prepare(
    `DELETE FROM run_events
     WHERE conversation_id IN (SELECT value FROM json_each(?))
        OR run_id IN (SELECT value FROM json_each(?))`,
  ).run(convJson, runJson);
  db.prepare("DELETE FROM run_file_changes WHERE run_id IN (SELECT value FROM json_each(?))").run(
    runJson,
  );
  db.prepare(
    `DELETE FROM run_recovery
     WHERE run_id IN (SELECT value FROM json_each(?))
        OR root_run_id IN (SELECT value FROM json_each(?))
        OR resumed_from IN (SELECT value FROM json_each(?))`,
  ).run(runJson, runJson, runJson);
  db.prepare(
    `DELETE FROM tool_executions
     WHERE run_id IN (SELECT value FROM json_each(?))
        OR root_run_id IN (SELECT value FROM json_each(?))`,
  ).run(runJson, runJson);

  const scopeKeysJson = JSON.stringify(convIds.map((id) => `dm:${botId}|${id}`));
  db.prepare(
    `DELETE FROM managed_worktree_bindings
     WHERE bot_id = ? AND scope_key IN (SELECT value FROM json_each(?))`,
  ).run(botId, scopeKeysJson);
  db.prepare(
    `DELETE FROM worktree_allocations
     WHERE bot_id = ? AND scope_key IN (SELECT value FROM json_each(?))`,
  ).run(botId, scopeKeysJson);
}

function filterUnreferencedSessions(db: DatabaseSync, files: string[]): string[] {
  if (files.length === 0) return [];
  const referenced = db.prepare(
    `SELECT 1 FROM (
       SELECT pi_session_file AS file FROM conversations WHERE pi_session_file = ?
       UNION ALL SELECT pi_session_file FROM bot_sessions WHERE pi_session_file = ?
       UNION ALL SELECT session_file FROM runs WHERE session_file = ?
       UNION ALL SELECT session_file FROM routine_runs WHERE session_file = ?
       UNION ALL SELECT session_file FROM conversation_retry_boundaries WHERE session_file = ?
     ) LIMIT 1`,
  );
  return files.filter((file) => !referenced.get(file, file, file, file, file));
}

/**
 * Permanently deletes one archived DM topic and all of its dependent records in a single
 * transaction, preserving audit_log and Bot memories. Returns the file cleanup manifest to run
 * after commit.
 */
export function deleteArchivedTopic(
  db: DatabaseSync,
  botId: string,
  topicId: string,
): CleanupManifest {
  IdSchema.parse(botId);
  IdSchema.parse(topicId);
  return transaction(db, () => {
    const scope = collectScope(db, botId, topicId);
    assertScopeIdle(db, scope.convJson, scope.approvalJson);
    const candidateSessions = collectCandidateSessions(
      db,
      scope.convJson,
      scope.msgJson,
      scope.runJson,
    );
    const attachments = collectAttachmentsForDeletion(db, scope.msgJson);
    const attachmentPaths = attachments.flatMap((item) =>
      [item.path, item.textPath].filter((value): value is string => value !== null),
    );

    deleteExternalRefs(
      db,
      botId,
      scope.convIds,
      scope.convJson,
      scope.msgJson,
      scope.runJson,
      scope.approvalJson,
    );

    // Deleting messages cascades attachments, message_attachment_links, chat_search_documents
    // (whose trigger removes chat_search_fts entries), retry boundaries, media & dispatch rows.
    db.prepare(
      "DELETE FROM messages WHERE conversation_id IN (SELECT value FROM json_each(?))",
    ).run(scope.convJson);
    db.prepare(
      "DELETE FROM bot_sessions WHERE conversation_id IN (SELECT value FROM json_each(?))",
    ).run(scope.convJson);
    // Deleting runs cascades delivery_evidence, execution_budgets/checkpoints, file_checkpoints,
    // memory_recall_observations, review_executions, run_diagnostics, task_attempts/instances.
    db.prepare("DELETE FROM runs WHERE id IN (SELECT value FROM json_each(?))").run(scope.runJson);
    // Deleting conversations cascades chat_notices, channel_guest_topics, execution_*,
    // external_agent_sessions, pi_dispatch_models, topic_folders, and nulls personal_todos.
    db.prepare("DELETE FROM conversations WHERE id IN (SELECT value FROM json_each(?))").run(
      scope.convJson,
    );

    // Clear Bot-level topic pointers if they still reference the deleted topic.
    const serializedTopic = JSON.stringify(topicId);
    db.prepare("DELETE FROM settings WHERE key = ? AND value = ?").run(
      `topic:${botId}`,
      serializedTopic,
    );
    db.prepare("DELETE FROM settings WHERE key = ? AND value = ?").run(
      `dispatch_workplace_prior:${botId}`,
      serializedTopic,
    );

    const sessionFiles = filterUnreferencedSessions(db, candidateSessions);
    return { sessionFiles, attachmentPaths, attachments };
  });
}
