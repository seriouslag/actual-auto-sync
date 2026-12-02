import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { inject } from 'vitest';

export function getWorkerDataDir(): string {
  return inject('e2eDataDir');
}

export function configureWorkerDataDir(): void {
  process.env.ACTUAL_DATA_DIR = getWorkerDataDir();
  // An empty value also masks a file override that dotenv may load later.
  process.env.ACTUAL_DATA_DIR_FILE = '';
}

/** Clear local budgets between scenarios while keeping the configured directory. */
export async function resetDataDir(): Promise<void> {
  const directory = getWorkerDataDir();
  for (const entry of await readdir(directory)) {
    await rm(join(directory, entry), { recursive: true, force: true });
  }
}
