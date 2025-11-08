import { execSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import Database from 'better-sqlite3';

// --- Configuration ---
const dbPath = path.join(process.cwd(), '.queue', 'queue.db');
const EXE = 'queuectl'; // Our CLI command

// --- Helper Functions ---

/**
 * A simple sleep utility
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Executes a shell command and prints its output.
 */
function run(command) {
  try {
    console.log(`\n> ${command}`);
    const output = execSync(command, { encoding: 'utf8' });
    console.log(output.trim());
    return output.trim();
  } catch (e) {
    console.error(`Command failed: ${command}`);
    console.error(e.message);
    // Re-throw to fail the test
    throw e;
  }
}

/**
 * Cleans the environment for a fresh test.
 */
function cleanup() {
  console.log("\n--- 🧹 Cleaning up ---");
  try {
    // Stop any running workers
    run(`${EXE} worker stop`);
  } catch (e) {
    // Ignore errors if no workers were running
  }
  // Delete the .queue directory
  fs.removeSync(path.join(process.cwd(), '.queue'));
  console.log("Cleanup complete.");
}

/**
 * Directly queries the DB to verify a test.
 */
function queryDB(sql) {
  if (!fs.existsSync(dbPath)) {
    return null; // DB doesn't exist, test will fail
  }
  const db = new Database(dbPath);
  const row = db.prepare(sql).get();
  db.close();
  return row;
}

// --- Test Scenarios ---

async function runTests() {
  try {
    // === Test 1: Basic Job Success Flow ===
    console.log("\n--- ✅ TEST 1: Basic Job Success ---");
    cleanup();
    run(`${EXE} config set max_retries 1`);
    // A command that will succeed on Windows
    run(`${EXE} enqueue "echo test1_success"`);
    run(`${EXE} worker start --count 1`);
    await sleep(2000); // Give worker time to run
    
    let job = queryDB(`SELECT state FROM jobs WHERE command = 'echo test1_success'`);
    if (job?.state !== 'completed') {
      throw new Error(`Test 1 FAILED: Job was not 'completed'. State: ${job?.state}`);
    }
    console.log("✅ Test 1 PASSED: Job completed successfully.");


    // === Test 2: Failed Job and DLQ Flow ===
    console.log("\n--- ✅ TEST 2: Job Fails and Moves to DLQ ---");
    cleanup();
    run(`${EXE} config set max_retries 1`); // 1 initial try + 1 retry
    run(`${EXE} config set backoff_base 1`); // 1s backoff for fast testing
    // A command that is guaranteed to fail
    run(`${EXE} enqueue "invalid_command_that_will_fail"`); 
    run(`${EXE} worker start --count 1`);
    
    // Wait for:
    // 1. Initial attempt (fails)
    // 2. Backoff (1s)
    // 3. Retry attempt (fails)
    // 4. Move to DLQ
    await sleep(4000); 

    job = queryDB(`SELECT state, attempts FROM jobs WHERE command LIKE 'invalid_command%'`);
    if (job?.state !== 'dead') {
      throw new Error(`Test 2 FAILED: Job was not 'dead'. State: ${job?.state}`);
    }
    if (job?.attempts !== 2) { // 1 initial + 1 retry = 2 attempts
      throw new Error(`Test 2 FAILED: Job attempts was not 2. Attempts: ${job?.attempts}`);
    }
    console.log("✅ Test 2 PASSED: Job failed and moved to DLQ.");


    // === Test 3: Job Persistence (Restart) ===
    console.log("\n--- ✅ TEST 3: Job Data Persists Restart ---");
    cleanup();
    run(`${EXE} enqueue "echo test3_persistence"`);
    
    // Verify job is 'pending'
    // ✅ FIX: Query for the *exact* command, not a partial 'LIKE'
    job = queryDB(`SELECT state FROM jobs WHERE command = 'echo test3_persistence'`);
    if (job?.state !== 'pending') {
      throw new Error(`Test 3 FAILED: Job was not 'pending' after enqueue. State: ${job?.state}`);
    }

    // Starting a worker *is* the restart test. It proves the worker
    // can read the job that was persisted to disk.
    run(`${EXE} worker start --count 1`);
    await sleep(2000);
    
    // ✅ FIX: Query for the *exact* command again
    job = queryDB(`SELECT state FROM jobs WHERE command = 'echo test3_persistence'`);
    if (job?.state !== 'completed') {
      throw new Error(`Test 3 FAILED: Job was not 'completed' after worker start. State: ${job?.state}`);
    }
    console.log("✅ Test 3 PASSED: Job data persists and is processed after restart.");


    // === Test 4: Multiple Workers (No Duplicates) ===
    console.log("\n--- ✅ TEST 4: Multiple Workers (No Duplicates) ---");
    cleanup();
    // Enqueue 5 jobs
    for (let i = 0; i < 5; i++) {
      // Use a valid, fast Windows command
      run(`${EXE} enqueue "echo job_num_${i}"`);
    }
    
    // Start 3 workers to fight over the 5 jobs
    run(`${EXE} worker start --count 3`);
    await sleep(4000); // Give them plenty of time

    const result = queryDB(`SELECT COUNT(*) as count FROM jobs WHERE state = 'completed'`);
    if (result?.count !== 5) {
      throw new Error(`Test 4 FAILED: Expected 5 completed jobs, but found ${result?.count}.`);
    }
    console.log("✅ Test 4 PASSED: Multiple workers processed 5 jobs without error.");


  } catch (error) {
    console.error("\n\n--- ❌ VALIDATION FAILED ---");
    console.error(error.message);
    process.exit(1);
  } finally {
    // Final cleanup
    cleanup();
  }
}

// Run the script
runTests();