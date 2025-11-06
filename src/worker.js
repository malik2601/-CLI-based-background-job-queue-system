import { exec } from 'child_process';
import path from 'path';
import fs from 'fs-extra';
import { 
  init as initDB, 
  closeDB, 
  getNextPendingJob, 
  updateJobState, 
  updateJobOnFailure,
  moveJobToDLQ 
} from './db.js';
import { getConfig, init as initConfig } from './config.js';

// --- PID File Setup ---
const pidDir = path.join(process.cwd(), '.queue', 'pids');
fs.ensureDirSync(pidDir);
// Use process.pid to create a unique PID file
const pidFilePath = path.join(pidDir, `${process.pid}.pid`);

/**
 * Writes the PID file for this worker.
 */
function writePidFile() {
  try {
    fs.writeFileSync(pidFilePath, '');
    console.log(`[Worker ${process.pid}] PID file written.`);
  } catch (e) {
    console.error(`[Worker ${process.pid}] FAILED to write PID file: ${e.message}`);
  }
}

/**
 * Removes the PID file for this worker.
 */
function removePidFile() {
  try {
    if (fs.existsSync(pidFilePath)) {
      fs.removeSync(pidFilePath);
      console.log(`[Worker ${process.pid}] PID file removed.`);
    }
  } catch (e) {
    console.error(`[Worker ${process.pid}] FAILED to remove PID file: ${e.message}`);
  }
}
// --- End PID File Setup ---


const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let isShuttingDown = false;

/**
 * Executes a shell command.
 */
function executeCommand(command) {
  return new Promise((resolve, reject) => {
    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error(`[Worker ${process.pid}] Job failed. Exit code: ${error.code}`);
        console.error(`[Worker ${process.pid}] Stderr: ${stderr}`);
        reject(error);
        return;
      }
      console.log(`[Worker ${process.pid}] Stdout: ${stdout}`);
      resolve({ exitCode: 0, stdout });
    });
  });
}

/**
 * The main loop for a single worker.
 */
async function startWorker() {
  console.log(`[Worker ${process.pid}] Starting...`);
  
  // 1. Worker writes its own PID file
  writePidFile();

  // 2. Worker initializes its *own* DB/Config connection
  initDB();
  initConfig();

  while (!isShuttingDown) {
    const job = getNextPendingJob();

    if (job) {
      console.log(`[Worker ${process.pid}] Picked up job: ${job.id} (${job.command})`);
      
      try {
        await executeCommand(job.command);
        console.log(`[Worker ${process.pid}] Job completed: ${job.id}`);
        updateJobState(job.id, 'completed');

      } catch (error) {
        // Job failed
        const config = getConfig(); // Get fresh config
        const newAttempts = job.attempts + 1;

        if (newAttempts > job.max_retries) {
      // Move to DLQ
      console.log(`[Worker ${process.pid}] Job failed, max retries reached: ${job.id}. Moving to DLQ.`);
      moveJobToDLQ(job.id, newAttempts); // <-- THIS IS THE FIX
    } else {
          // Retry with exponential backoff
          const delayMs = Math.pow(config.backoff_base, newAttempts) * 1000;
          const nextRetry = new Date(Date.now() + delayMs).toISOString();
          
          console.log(`[Worker ${process.pid}] Job failed: ${job.id}. Retrying in ${delayMs}ms. Attempt ${newAttempts}/${job.max_retries}`);
          updateJobOnFailure(job.id, newAttempts, nextRetry);
        }
      }
    } else {
      // No job found, poll again after a short delay
      await sleep(1000);
    }
  }

  // 3. Worker cleans up before exiting
  console.log(`[Worker ${process.pid}] Gracefully shutting down.`);
  removePidFile(); // Remove its own PID file
  closeDB(); // Close its DB connection
  process.exit(0);
}

// --- Graceful Shutdown Handling ---

// Handles 'queuectl worker stop'
process.on('SIGTERM', () => {
  console.log(`[Worker ${process.pid}] Received SIGTERM, finishing current job...`);
  isShuttingDown = true;
  // The loop will exit, and cleanup will run
});

// Handles Ctrl+C (if running worker in foreground)
process.on('SIGINT', () => {
  console.log(`[Worker ${process.pid}] Received SIGINT, shutting down immediately.`);
  removePidFile();
  closeDB();
  process.exit(1);
});

// 4. Start the worker logic
startWorker();      