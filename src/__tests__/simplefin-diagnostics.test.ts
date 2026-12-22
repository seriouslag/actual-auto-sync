import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { inspect } from 'node:util';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  bootstrapServer,
  claimSimpleFinToken,
  fetchFreshSimpleFinToken,
  fetchSimpleFinAccountsWithAccessKey,
  getMockSimpleFinAccessKey,
  getSimpleFinAccessKey,
  getSimpleFinAccounts,
  linkAccountToSimpleFin,
  setSimpleFinCredentials,
  startMockSimpleFinServer,
  stopMockSimpleFinServer,
} from './e2e/setup.js';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@actual-app/api', () => ({ internal: { send } }));

const username = 'marker-user';
const password = 'marker/pass';
const account = {
  id: 'marker-account-id',
  name: 'marker-account',
  balance: '9831452.67',
  currency: 'USD',
  org: { id: 'marker-org-id', name: 'marker-institution', domain: null },
};
const claimUrl = 'https://demo.invalid/simplefin/claim/DEMO-marker-token';
const token = Buffer.from(claimUrl).toString('base64');
const accessKey = `https://${username}:${encodeURIComponent(password)}@demo.invalid/marker-key`;
const sensitive = [
  username,
  password,
  encodeURIComponent(password),
  'marker-token',
  'marker-key',
  token.slice(0, 20),
  account.id,
  account.name,
  account.balance,
  account.org.name,
  Buffer.from(`${username}:${encodeURIComponent(password)}`).toString('base64'),
];
const responseBody = sensitive.join(' ');
let diagnostics: string[];

beforeEach(() => {
  diagnostics = [];
  const capture = new Writable({
    write(chunk, _encoding, done) {
      diagnostics.push(chunk.toString());
      done();
    },
  });
  vi.stubGlobal('console', new Console({ stdout: capture, stderr: capture }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  const output = diagnostics.join('\n');
  expect(sensitive.some((marker) => output.includes(marker))).toBe(false);
});

async function captureFailure(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
  } catch (error) {
    diagnostics.push(inspect(error, { showHidden: true, depth: null }));
    return error instanceof Error ? error.message : '';
  }
  throw new Error('Expected SimpleFIN operation to fail');
}

it('fetches a demo token, claims it and discovers accounts without printing private data', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(claimUrl))
      .mockResolvedValueOnce(new Response(accessKey))
      .mockResolvedValueOnce(Response.json({ accounts: [account], errors: [] })),
  );
  const fresh = await fetchFreshSimpleFinToken();
  const key = await claimSimpleFinToken(fresh);
  const data = await fetchSimpleFinAccountsWithAccessKey(key);
  expect(fresh === token && key === accessKey && data.accounts[0].id === account.id).toBe(true);
});

it('retains HTTP status for failed claims and account discovery without exposing the body', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(responseBody, { status: 403 }))
      .mockResolvedValueOnce(new Response(responseBody, { status: 502 })),
  );
  expect(await captureFailure(claimSimpleFinToken(token))).toContain('403');
  expect(await captureFailure(fetchSimpleFinAccountsWithAccessKey(accessKey))).toContain('502');
});

it.each([
  [403, 'Forbidden'],
  [410, 'Gone'],
  [400, 'Upstream returned 410'],
])(
  'replaces a spent token on HTTP %i only when fresh fetching is enabled',
  async (status, reason) => {
    const spent = () => new Response(`${reason} ${responseBody}`, { status });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(spent())
        .mockResolvedValueOnce(spent())
        .mockResolvedValueOnce(new Response(claimUrl))
        .mockResolvedValueOnce(new Response(accessKey)),
    );
    expect(await captureFailure(getSimpleFinAccessKey({ setupToken: token }, false))).toContain(
      'already claimed',
    );
    expect((await getSimpleFinAccessKey({ setupToken: token }, true)) === accessKey).toBe(true);
  },
);

it('surfaces an unrelated claim failure even when fresh tokens are enabled', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(new Response(responseBody, { status: 503 })),
  );
  expect(await captureFailure(getSimpleFinAccessKey({ setupToken: token }, true))).toContain('503');
});

it('discards input from URL parsing errors and fetch errors with nested causes', async () => {
  const fetchError = new Error('fetch failed', { cause: new Error(responseBody) });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(fetchError));
  await captureFailure(fetchSimpleFinAccountsWithAccessKey(responseBody));
  await captureFailure(fetchSimpleFinAccountsWithAccessKey(accessKey));
  await captureFailure(claimSimpleFinToken(token));
  await captureFailure(fetchFreshSimpleFinToken());
});

it('discards malformed account response data from JSON parsing errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(account.name)));
  await captureFailure(fetchSimpleFinAccountsWithAccessKey(accessKey));
});

it('drops errors containing credentials or account data from the Actual SimpleFIN API', async () => {
  send.mockRejectedValue(new Error(responseBody));
  await captureFailure(setSimpleFinCredentials(accessKey));
  await captureFailure(getSimpleFinAccounts());
  await captureFailure(
    linkAccountToSimpleFin(account.id, account.id, account.org.name, 'demo.invalid'),
  );
});

it('prefers an explicit mock key and falls back to the in-process mock without a URL', () => {
  vi.stubEnv('MOCK_SIMPLEFIN_ACCESS_KEY', accessKey);
  vi.stubEnv('MOCK_SIMPLEFIN_URL', 'invalid');
  vi.stubEnv('MOCK_SIMPLEFIN_PASSWORD', undefined);
  expect(getMockSimpleFinAccessKey()).toBe(accessKey);

  vi.stubEnv('MOCK_SIMPLEFIN_ACCESS_KEY', undefined);
  vi.stubEnv('MOCK_SIMPLEFIN_URL', undefined);
  expect(getMockSimpleFinAccessKey()).toBeUndefined();
});

it('builds a mock access key with the default or configured username', () => {
  vi.stubEnv('MOCK_SIMPLEFIN_ACCESS_KEY', undefined);
  vi.stubEnv('MOCK_SIMPLEFIN_URL', 'http://mock-simplefin:8080');
  vi.stubEnv('MOCK_SIMPLEFIN_PASSWORD', password);
  vi.stubEnv('MOCK_SIMPLEFIN_USERNAME', undefined);
  expect(getMockSimpleFinAccessKey()).toBe(
    `http://test:${encodeURIComponent(password)}@mock-simplefin:8080/`,
  );

  vi.stubEnv('MOCK_SIMPLEFIN_USERNAME', username);
  vi.stubEnv('MOCK_SIMPLEFIN_URL', 'https://demo.invalid/marker-key');
  expect(getMockSimpleFinAccessKey()).toBe(accessKey);
});

it.each([
  ['MOCK_SIMPLEFIN_URL', 'ftp://demo.invalid'],
  ['MOCK_SIMPLEFIN_URL', responseBody],
  ['MOCK_SIMPLEFIN_PASSWORD', undefined],
  ['MOCK_SIMPLEFIN_PASSWORD', ''],
  ['MOCK_SIMPLEFIN_USERNAME', ''],
])('rejects invalid %s without exposing mock credentials', async (field, value) => {
  vi.stubEnv('MOCK_SIMPLEFIN_ACCESS_KEY', undefined);
  vi.stubEnv('MOCK_SIMPLEFIN_URL', 'http://mock-simplefin:8080');
  vi.stubEnv('MOCK_SIMPLEFIN_PASSWORD', password);
  vi.stubEnv('MOCK_SIMPLEFIN_USERNAME', username);
  vi.stubEnv(field, value);
  const message = await captureFailure(Promise.resolve().then(getMockSimpleFinAccessKey));
  expect(message).toContain(field);
});

it('starts a mock server with configurable credentials without printing them', async () => {
  const { server } = await startMockSimpleFinServer({ port: 0, username, password });
  await stopMockSimpleFinServer(server);
});

it('keeps private details out of bootstrap failure diagnostics', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(responseBody, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ status: 'error', reason: responseBody })),
  );
  expect(await captureFailure(bootstrapServer())).toContain('502');
  expect(await captureFailure(bootstrapServer())).toContain('200');
});

it('discards nested errors when reading a credential-bearing response fails', async () => {
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error(responseBody));
      },
    }),
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  expect(await captureFailure(claimSimpleFinToken(token))).toContain('Failed to read response');
});

it('uses a pre-claimed key and only fetches a new token with explicit opt-in', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect((await getSimpleFinAccessKey({ accessKey, setupToken: token }, false)) === accessKey).toBe(
    true,
  );
  expect(await captureFailure(getSimpleFinAccessKey({}, false))).toContain(
    'No SimpleFIN token source',
  );
  expect(fetch).not.toHaveBeenCalled();
});
