const jobs = [];
let draining = false;

export function enqueue(job) {
  jobs.push(job);
  if (draining) return;
  draining = true;
  setImmediate(drain);
}

async function drain() {
  while (jobs.length) {
    const job = jobs.shift();
    try {
      await job();
    } catch (err) {
      const { logger } = await import('../utils/logger.js');
      logger.error({ message: err.message }, 'webhook job failed');
    }
  }
  draining = false;
}

export function resetQueue() {
  jobs.length = 0;
  draining = false;
}
