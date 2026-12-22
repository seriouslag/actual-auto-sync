/**
 * Mock SimpleFIN Server
 *
 * This server mimics the SimpleFIN API for E2E testing purposes.
 * It supports the same endpoints and response formats that the actual SimpleFIN service uses.
 *
 * Endpoints:
 * - GET /accounts?balances-only=1 → Returns account list for discovery
 * - GET /accounts?account=X&start-date=Y&pending=1 → Returns transactions
 */
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { URL } from 'node:url';

import {
  type MockAccount,
  type MockTransaction,
  getAccountById,
  getAllAccounts,
  getTransactionsForAccount,
} from './fixtures.js';

export interface MockSimpleFinConfig {
  port: number;
  username: string;
  password: string;
}

function resolveConfig(config: Partial<MockSimpleFinConfig>): MockSimpleFinConfig {
  return {
    port: config.port ?? 8080,
    username: config.username ?? 'test',
    password: config.password || randomUUID(),
  };
}

/**
 * Validates Basic Auth credentials from the Authorization header
 */
function validateAuth(authHeader: string | undefined, config: MockSimpleFinConfig): boolean {
  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return false;
  }

  const base64Credentials = authHeader.slice(6);

  let credentials: string;
  try {
    credentials = Buffer.from(base64Credentials, 'base64').toString('utf8');
  } catch {
    // Malformed base64 credentials
    return false;
  }

  const separatorIndex = credentials.indexOf(':');
  if (separatorIndex === -1) {
    // Missing "username:password" separator
    return false;
  }

  const username = credentials.slice(0, separatorIndex);
  const password = credentials.slice(separatorIndex + 1);

  return username === config.username && password === config.password;
}

/**
 * Formats a SimpleFIN transaction response
 */
function formatTransactionResponse(transaction: MockTransaction): object {
  return {
    id: transaction.id,
    posted: Math.floor(transaction.posted.getTime() / 1000),
    amount: transaction.amount,
    payee: transaction.payee,
    description: transaction.description,
    pending: transaction.pending,
    transacted_at: transaction.transactedAt
      ? Math.floor(transaction.transactedAt.getTime() / 1000)
      : undefined,
  };
}

/**
 * Formats a SimpleFIN account response
 */
function formatAccountResponse(
  account: MockAccount,
  includeTransactions: boolean,
  startDate?: Date,
): object {
  const baseAccount = {
    id: account.id,
    name: account.name,
    balance: account.balance,
    'balance-date': Math.floor(account.balanceDate.getTime() / 1000),
    currency: account.currency,
    org: {
      id: account.org.id,
      name: account.org.name,
      domain: account.org.domain,
    },
    transactions: [] as object[],
  };

  if (includeTransactions) {
    const transactions = getTransactionsForAccount(account.id, startDate);
    baseAccount.transactions = transactions.map(formatTransactionResponse);
  }

  return baseAccount;
}

/**
 * Handles GET /accounts requests
 */
function handleAccountsRequest(url: URL): { status: number; body: object } {
  const balancesOnly = url.searchParams.get('balances-only') === '1';
  const accountIds = url.searchParams.getAll('account');
  const startDateParam = url.searchParams.get('start-date');
  const includePending = url.searchParams.get('pending') === '1';

  const startDate = startDateParam ? new Date(Number(startDateParam) * 1000) : undefined;

  let accounts: MockAccount[];
  if (accountIds.length > 0) {
    accounts = accountIds
      .map((id) => getAccountById(id))
      .filter((a): a is MockAccount => a !== undefined);
  } else {
    accounts = getAllAccounts();
  }

  const includeTransactions = !balancesOnly && (accountIds.length > 0 || includePending);

  const formattedAccounts = accounts.map((account) =>
    formatAccountResponse(account, includeTransactions, startDate),
  );

  return {
    status: 200,
    body: {
      accounts: formattedAccounts,
      errors: [],
    },
  };
}

function handleRequest(req: http.IncomingMessage, config: MockSimpleFinConfig) {
  const url = URL.parse(req.url || '/', 'http://localhost');
  if (!url) {
    return { status: 400, body: { error: 'Bad request' } };
  }
  if (url.pathname === '/health') {
    return { status: 200, body: { status: 'ok' } };
  }
  if (!validateAuth(req.headers.authorization, config)) {
    return { status: 403, body: { error: 'Forbidden' } };
  }

  // Actual server can request `//accounts` when access keys include a trailing slash.
  // In Docker this can normalize to `/`, so we accept all equivalent account paths.
  const isAccountsPath =
    url.pathname === '/' ||
    url.pathname === '/accounts' ||
    url.pathname === '//accounts' ||
    url.pathname === '/simplefin/accounts' ||
    url.pathname === '/simplefin//accounts';

  if (req.method === 'GET' && isAccountsPath) {
    return handleAccountsRequest(url);
  }
  return { status: 404, body: { error: 'Not found' } };
}

export function createMockSimpleFinServer(config: Partial<MockSimpleFinConfig> = {}): http.Server {
  const finalConfig = resolveConfig(config);

  return http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');

    try {
      const { status, body } = handleRequest(req, finalConfig);
      res.statusCode = status;
      res.end(JSON.stringify(body));
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });
}

/**
 * Starts the mock server and returns a promise that resolves when it's ready
 */
export function startMockSimpleFinServer(
  config: Partial<MockSimpleFinConfig> = {},
): Promise<{ server: http.Server; url: string; accessKey: string }> {
  const finalConfig = resolveConfig(config);
  const server = createMockSimpleFinServer(finalConfig);

  return new Promise((resolve, reject) => {
    server.on('error', reject);

    server.listen(finalConfig.port, () => {
      // When tests request port 0, report the port assigned by the OS.
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : finalConfig.port;
      const url = `http://localhost:${port}`;

      console.log(`Mock SimpleFIN server started at ${url}`);

      resolve({
        server,
        url,
        accessKey: `http://${finalConfig.username}:${finalConfig.password}@localhost:${port}/`,
      });
    });
  });
}

/**
 * Stops the mock server
 */
export function stopMockSimpleFinServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => {
      if (err) {
        reject(err);
      } else {
        console.log('Mock SimpleFIN server stopped');
        resolve();
      }
    });
  });
}
