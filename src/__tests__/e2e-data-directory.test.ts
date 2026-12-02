import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TestProject } from 'vitest/node';

import setup from './e2e/global-setup.js';

const { injectDirectory } = vi.hoisted(() => ({ injectDirectory: vi.fn<() => string>() }));
vi.mock('vitest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vitest')>()),
  inject: injectDirectory,
}));

let parent: string;
let production: string;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'actual-directory-test-'));
  production = join(parent, 'production');
  await mkdir(production);
  await writeFile(join(production, 'budget'), 'keep');
  vi.stubEnv('ACTUAL_DATA_DIR', production);
  vi.stubEnv('E2E_DATA_DIR_PARENT', parent);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(parent, { recursive: true, force: true });
});

async function allocateRun() {
  const provide = vi.fn<TestProject['provide']>();
  const cleanup = await setup({ provide });
  const [[, directory]] = provide.mock.calls;
  return { directory, cleanup };
}

it('cleans only its allocated directory, including on repeated teardown', async () => {
  const first = await allocateRun();
  const second = await allocateRun();
  expect(dirname(first.directory)).toBe(parent);
  expect(dirname(second.directory)).toBe(parent);
  expect(first.directory).not.toBe(second.directory);
  await writeFile(join(second.directory, 'sibling-budget'), 'keep sibling');

  await first.cleanup();
  await expect(readdir(first.directory)).rejects.toMatchObject({ code: 'ENOENT' });
  // Another owner may have taken the old name since the first teardown.
  await mkdir(first.directory);
  await first.cleanup();
  await expect(readdir(first.directory)).resolves.toEqual([]);
  await expect(readFile(join(second.directory, 'sibling-budget'), 'utf8')).resolves.toBe(
    'keep sibling',
  );
  await expect(readFile(join(production, 'budget'), 'utf8')).resolves.toBe('keep');
  await second.cleanup();
});

it('removes an allocated directory when publishing the worker configuration fails', async () => {
  await expect(
    setup({
      provide() {
        throw new Error('setup interrupted');
      },
    }),
  ).rejects.toThrow('setup interrupted');
  await expect(readdir(parent)).resolves.toEqual(['production']);
  await expect(readFile(join(production, 'budget'), 'utf8')).resolves.toBe('keep');
});

it('uses the allocated path for SDK and service configuration and resets only that run', async () => {
  const run = await allocateRun();
  injectDirectory.mockReturnValue(run.directory);
  const directoryFile = join(parent, 'data-dir-file');
  await writeFile(directoryFile, production);
  vi.stubEnv('ACTUAL_DATA_DIR_FILE', directoryFile);

  const { configureWorkerDataDir, resetDataDir } = await import('./e2e/worker-data-directory.js');
  const { getConfiguration } = await import('../docker-secret.js');
  configureWorkerDataDir();
  expect(process.env.ACTUAL_DATA_DIR).toBe(run.directory);
  await expect(getConfiguration('ACTUAL_DATA_DIR')).resolves.toBe(run.directory);

  // Even a changed environment must not redirect a reset into existing data.
  process.env.ACTUAL_DATA_DIR = production;
  const budget = join(run.directory, 'test-budget');
  await mkdir(budget);
  await writeFile(join(budget, 'metadata.json'), '{}');
  await resetDataDir();
  await expect(readdir(run.directory)).resolves.toEqual([]);
  await expect(readFile(join(production, 'budget'), 'utf8')).resolves.toBe('keep');
  await run.cleanup();
});

it('allocates under the OS temp directory by default', async () => {
  vi.stubEnv('E2E_DATA_DIR_PARENT', undefined);
  const run = await allocateRun();
  try {
    expect(dirname(run.directory)).toBe(tmpdir());
    await expect(readdir(run.directory)).resolves.toEqual([]);
  } finally {
    await run.cleanup();
  }
});
