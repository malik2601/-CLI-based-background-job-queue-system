import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs-extra';

const dbDir = path.join(process.cwd(), '.queue');
fs.ensureDirSync(dbDir);
const dbPath = path.join(dbDir, 'queue.db');

// --- DB connection ---
let db;

/**
 * Lazily gets the database connection.
 */
function getDB() {
  if (db) return db;
  db = new Database(dbPath);
  return db;
}

/**
 * Initializes the database schema.
 */
function init() {
  getDB().exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      command TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      next_retry_at TEXT NULL
    );
  `);
}

/**
 * Adds a new job to the queue.
 */
function addJob(id, command, max_retries) {
  const now = new Date().toISOString();
  const stmt = getDB().prepare(`
    INSERT INTO jobs (id, command, state, max_retries, created_at, updated_at)
    VALUES (?, ?, 'pending', ?, ?, ?)
  `);
  stmt.run(id, command, max_retries, now, now);
  return { id, command, state: 'pending', attempts: 0, max_retries, created_at: now, updated_at: now };
}

/**
 * Fetches the next available job (fresh transaction each time).
 */
function getNextPendingJob() {
  const now = new Date().toISOString();

  // Fresh transaction for every call
  const transaction = getDB().transaction(() => {
    const job = getDB().prepare(`
      SELECT * FROM jobs
      WHERE (state = 'pending' OR (state = 'failed' AND next_retry_at <= ?))
      ORDER BY created_at
      LIMIT 1
    `).get(now);

    if (job) {
      getDB().prepare(`
        UPDATE jobs
        SET state = 'processing', updated_at = ?
        WHERE id = ?
      `).run(now, job.id);
      return job;
    }
    return null;
  });

  return transaction();
}

/**
 * Updates a job's state.
 */
function updateJobState(id, state) {
  getDB().prepare(`
    UPDATE jobs
    SET state = ?, updated_at = ?
    WHERE id = ?
  `).run(state, new Date().toISOString(), id);
}

/**
 * Updates a job on failure.
 */
function updateJobOnFailure(id, attempts, next_retry_at) {
  getDB().prepare(`
    UPDATE jobs
    SET state = 'failed', attempts = ?, updated_at = ?, next_retry_at = ?
    WHERE id = ?
  `).run(attempts, new Date().toISOString(), next_retry_at, id);
}

/**
 * Returns summary of all job states.
 */
function getJobStatusSummary() {
  const stmt = getDB().prepare(`
    SELECT state, COUNT(*) as count
    FROM jobs
    GROUP BY state
  `);
  return stmt.all();
}

/**
 * Moves a job to the DLQ ('dead') and updates its final attempt count.
 */
function moveJobToDLQ(id, attempts) {
  getDB().prepare(`
    UPDATE jobs
    SET state = 'dead', attempts = ?, updated_at = ?
    WHERE id = ?
  `).run(attempts, new Date().toISOString(), id);
}

/**
 * Closes the database connection (if open).
 */
function closeDB() {
  if (db) {
    db.close();
    db = null;
  }
}

export {
  init,
  addJob,
  getNextPendingJob,
  updateJobState,
  updateJobOnFailure,
  getJobStatusSummary,
  closeDB,
  moveJobToDLQ // <-- ADD THIS LINE
};