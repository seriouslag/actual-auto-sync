import { once } from 'node:events';
import { get } from 'node:http';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import {
  accounts,
  getAccountById,
  startMockSimpleFinServer,
  stopMockSimpleFinServer,
} from './e2e/mock-simplefin/index.js';

let mock: Awaited<ReturnType<typeof startMockSimpleFinServer>>;

beforeAll(async () => {
  mock = await startMockSimpleFinServer({ port: 0 });
});

afterAll(async () => {
  await stopMockSimpleFinServer(mock.server);
});

function authHeaders(accessKey: string) {
  const { username, password } = new URL(accessKey);
  return { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` };
}

it('gives each in-process mock its own credentials', async () => {
  const other = await startMockSimpleFinServer({ port: 0 });
  try {
    const response = await fetch(`${mock.url}/accounts`, { headers: authHeaders(other.accessKey) });
    expect(response.status).toBe(403);
  } finally {
    await stopMockSimpleFinServer(other.server);
  }
});

it('ignores inherited account names and keeps valid accounts in mixed queries', async () => {
  for (const id of ['constructor', 'toString', '__proto__']) {
    expect(getAccountById(id)).toBeUndefined();
  }
  const response = await fetch(`${mock.url}/accounts?account=constructor&account=ACT-001`, {
    headers: authHeaders(mock.accessKey),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ accounts: [{ id: 'ACT-001' }], errors: [] });
});

it('rejects an invalid request target and continues serving health checks', async () => {
  // Pass the target directly so the client doesn't normalize the path.
  const [response] = await once(get(mock.url, { path: '//' }), 'response');
  response.resume();
  expect(response.statusCode).toBe(400);
  await expect(fetch(`${mock.url}/health`)).resolves.toMatchObject({ status: 200 });
});

it('contains unexpected fixture errors without exposing their details', async () => {
  const spy = vi.spyOn(accounts['ACT-001'].balanceDate, 'getTime').mockImplementationOnce(() => {
    throw new Error('internal fixture details');
  });
  try {
    const response = await fetch(`${mock.url}/accounts?account=ACT-001`, {
      headers: authHeaders(mock.accessKey),
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
  } finally {
    spy.mockRestore();
  }
  await expect(
    fetch(`${mock.url}/accounts`, { headers: authHeaders(mock.accessKey) }),
  ).resolves.toMatchObject({ status: 200 });
});
