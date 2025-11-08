#!/usr/bin/env node

import { Command } from 'commander';
import { spawn } from 'child_process'; // ✅ replaced fork with spawn
import path from 'path';
import fs from 'fs-extra';
import { fileURLToPath } from 'url';
import { 
  init as initDB, 
  addJob, 
  getJobStatusSummary, 
  closeDB 
} from '../src/db.js';
import { init as initConfig, getConfig, setConfig } from '../src/config.js';

// --- Setup paths ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerScriptPath = path.resolve(__dirname, '../src/worker.js');
const pidDir = path.join(process.cwd(), '.queue', 'pids');

// Ensure PID directory exists
fs.ensureDirSync(pidDir);

// --- Initialize CLI program ---
const program = new Command();

program
  .name('queuectl')
  .description('A CLI-based background job queue system');

// ---------------- ENQUEUE COMMAND ----------------
program
  .command('enqueue <command>')
  .description('Add a new job to the queue')
  .action((command) => {
    initDB();
    initConfig();
    const config = getConfig();
    const id = `job_${Date.now()}`;
    addJob(id, command, config.max_retries);
    console.log(`Job enqueued with ID: ${id}`);
    closeDB();
  });

// ---------------- WORKER COMMANDS ----------------
const worker = program.command('worker')
  .description('Manage worker processes');

worker
  .command('start')
  .description('Start one or more workers')
  .option('-c, --count <number>', 'Number of workers to start', '1')
  .action((options) => {
    const count = parseInt(options.count, 10);
    console.log(`Starting ${count} worker(s)...`);

    for (let i = 0; i < count; i++) {
      // ✅ Use spawn instead of fork for true detachment (Windows safe)
      const child = spawn('node', [workerScriptPath], {
        detached: true,
        stdio: 'ignore', // prevents blocking terminal
      });

      // Save PID file
      fs.writeFileSync(path.join(pidDir, `${child.pid}.pid`), '');
      console.log(`Worker started with PID: ${child.pid}`);

      // Allow CLI to exit immediately
      child.unref();
    }
  });

worker
  .command('stop')
  .description('Stop all running workers gracefully (sends SIGTERM)')
  .action(() => {
    if (!fs.existsSync(pidDir)) {
      console.log("No workers running.");
      return;
    }

    const pids = fs.readdirSync(pidDir).map(file => file.split('.')[0]);
    if (pids.length === 0) {
      console.log("No workers running.");
      return;
    }

    pids.forEach(pid => {
      try {
        process.kill(parseInt(pid, 10), 'SIGTERM'); // graceful shutdown
        fs.removeSync(path.join(pidDir, `${pid}.pid`));
        console.log(`Sent SIGTERM to worker ${pid}`);
      } catch (e) {
        console.warn(`Failed to stop worker ${pid}. It may have already exited.`);
        fs.removeSync(path.join(pidDir, `${pid}.pid`)); // cleanup stale PID file
      }
    });
  });

worker
  .command('status')
  .description('Show currently active worker PIDs')
  .action(() => {
    if (!fs.existsSync(pidDir)) {
      console.log("No worker directory found.");
      return;
    }

    const pids = fs.readdirSync(pidDir).map(file => file.split('.')[0]);
    if (pids.length === 0) {
      console.log("No workers currently running.");
      return;
    }

    console.log("Active workers:");
    pids.forEach(pid => console.log(`- PID: ${pid}`));
  });

// ---------------- CONFIG COMMANDS ----------------
const config = program.command('config')
  .description('Manage configuration');

config
  .command('set <key> <value>')
  .description('Set a configuration value')
  .action((key, value) => {
    initConfig();
    setConfig(key, value);
    console.log(`Config set: ${key} = ${value}`);
  });

// ---------------- STATUS COMMAND ----------------
program
  .command('status')
  .description('Show summary of all job states')
  .action(() => {
    initDB();
    const summary = getJobStatusSummary();
    if (summary.length === 0) {
      console.log("No jobs in the queue.");
      closeDB();
      return;
    }
    console.log("Job Status Summary:");
    console.table(summary);
    closeDB();
  });

// ---------------- PARSE CLI ----------------
program.parse(process.argv);
