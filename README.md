
`queuectl` is a minimal, production-grade, CLI-based job queue system built with Node.js. It is designed to manage background jobs, handle retries with exponential backoff, and provide a Dead Letter Queue (DLQ) for permanently failed jobs.

This project is built to be robust, avoiding common pitfalls like race conditions (via atomic transactions) and job loss .
  * **Persistent Storage:** Job data persists across restarts using an embedded SQLite database.
  * **Concurrent Workers:** Run multiple worker processes in the background to process jobs in parallel.
  * **Automatic Retries:** Failed jobs (e.g., non-zero exit codes) are automatically retried.
  * **Exponential Backoff:** Retries use a configurable exponential delay (`delay = base ^ attempts`).
  * **Dead Letter Queue (DLQ):** Jobs that exhaust all configured retries are moved to a `dead` state.
  * **Graceful Shutdown:** Workers can be stopped gracefully (`SIGTERM`), allowing them to finish their current job before exiting.
  * **CLI Interface:** All operations are managed through a clean `queuectl` command.

## 📦 Installation

1.  **Clone the repository (or download the files):**
    ```bash
    git clone https://your-repo-url/queuectl.git
    cd queuectl
    ```
2.  **Install dependencies:**
    ```bash
    npm install
    ```
3.  **Link the CLI for local development:**
    This makes the `queuectl` command available in your terminal.
    ```bash
    npm link
    ```

## 🛠️ Usage (CLI Commands)

The main command is `queuectl`.

| Category | Command Example | Description |
| :--- | :--- | :--- |
| **Enqueue** | `queuectl enqueue "echo 'Job Complete'"` | Adds a new job to the queue. |
| **Workers** | `queuectl worker start --count 3` | Starts 3 worker processes in the background. |
| | `queuectl worker stop` | Gracefully stops all running workers. |
| **Status** | `queuectl status` | Shows a summary of all job states (pending, completed, etc.). |
| **Config** | `queuectl config set max_retries 3` | Sets a configuration value. |
| | `queuectl config set backoff_base 2` | Sets the base for exponential backoff. |

## 🏗️ How It Works

### 1\. Persistence

All job and configuration data is stored in the `.queue/` directory, which is created in the folder where you run the command.

  * `.queue/queue.db`: An SQLite database holding all job definitions, states, and retry counts.
  * `.queue/config.json`: A JSON file for storing settings like `max_retries` and `backoff_base`.
  * `.queue/pids/`: Stores the Process IDs (PIDs) of running workers.

### 2\. Worker Lifecycle

  * When you run `queuectl worker start`, the CLI uses `spawn` to launch one or more `src/worker.js` processes in the background (detached).
  * Each worker is responsible for writing its own PID file to `.queue/pids/` upon starting.
  * Each worker runs an infinite loop, polling the database for jobs. It uses an **atomic transaction** (`getNextPendingJob`) to find and lock a job, preventing race conditions.
  * When `queuectl worker stop` is run, it reads the PIDs from `.queue/pids/` and sends a `SIGTERM` signal to each worker.
  * The worker process (`src/worker.js`) traps the `SIGTERM` signal, sets a flag `isShuttingDown = true`, and finishes its current job. The loop then terminates, and the worker cleans up its own PID file and exits gracefully.

### 3\. Job Lifecycle

A job moves through the following states:

1.  **`pending`**: Newly enqueued, waiting for a worker.
2.  **`processing`**: Atomically locked and picked up by a worker.
3.  **`completed`**: The job's command exited with code 0.
4.  **`failed`**: The job's command failed (non-zero exit) and will be retried.
5.  **`dead`**: The job exhausted all `max_retries` and was moved to the Dead Letter Queue.

## 🧪 Validation & Testing

The project includes an end-to-end validation script that tests all core flows as required by the spec.

To run the script:

```bash
node validate.js
```

This script will automatically:

1.  Clean the environment (stop workers, delete old data).
2.  **Test 1:** Verify a successful job run.
3.  **Test 2:** Verify a failed job correctly retries and moves to the DLQ.
4.  **Test 3:** Verify that a job persists to disk and can be picked up after a "restart."
5.  **Test 4:** Verify that multiple workers can process multiple jobs without duplicates or errors.