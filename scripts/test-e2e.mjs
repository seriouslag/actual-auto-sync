import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// Share one URL-safe password between the mock and its client for this run only.
process.env.MOCK_SIMPLEFIN_PASSWORD = randomUUID();
const compose = spawn(
  'docker',
  [
    'compose',
    '-f',
    'docker-compose.e2e.yml',
    'up',
    '--build',
    '--abort-on-container-exit',
    '--exit-code-from',
    'e2e-tests',
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);
compose.once('close', (exitCode) => {
  process.exitCode = exitCode ?? 1;
});
