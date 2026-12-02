import { expect, it, vi } from 'vitest';

import { createCronJob } from '../cron.js';
import { sync } from '../utils.js';

vi.mock('@actual-app/api', () => ({ shutdown: vi.fn() }));
vi.mock('../env.js', () => ({
  env: { CRON_SCHEDULE: '* * * * * *', TIMEZONE: 'Etc/UTC', RUN_ON_START: true },
}));
vi.mock('../utils.js', () => ({ sync: vi.fn() }));

it('skips scheduled ticks during startup sync and resumes after completion', async () => {
  vi.useFakeTimers();
  const startup = Promise.withResolvers<void>();
  vi.mocked(sync).mockImplementationOnce(() => startup.promise);
  const job = createCronJob();
  try {
    job.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sync).toHaveBeenCalledTimes(1);
    startup.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sync).toHaveBeenCalledTimes(2);
  } finally {
    startup.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await job.stop();
    vi.useRealTimers();
  }
});
