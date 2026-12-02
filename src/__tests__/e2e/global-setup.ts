import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    e2eDataDir: string;
  }
}

/** Allocate once per Vitest run, before any test file imports service configuration. */
export default async function setup(project: Pick<TestProject, 'provide'>) {
  const parent = resolve(process.env.E2E_DATA_DIR_PARENT || tmpdir());
  const directory = await mkdtemp(join(parent, 'actual-auto-sync-'));
  let removed = false;

  async function cleanup() {
    if (!removed) {
      await rm(directory, { recursive: true, force: true });
      removed = true;
    }
  }

  try {
    project.provide('e2eDataDir', directory);
  } catch (error) {
    await cleanup();
    throw error;
  }
  return cleanup;
}
