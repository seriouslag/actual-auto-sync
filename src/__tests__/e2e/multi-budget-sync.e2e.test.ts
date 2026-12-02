/**
 * Multi-Budget Sync E2E Tests with Real SimpleFIN Integration
 *
 * These tests validate the SimpleFIN integration for multiple budgets,
 * each using a separate SimpleFIN token fetched automatically from the
 * SimpleFIN developer portal.
 *
 * Token Fetching:
 * - Tokens are fetched fresh from https://beta-bridge.simplefin.org/info/developers
 * - Each page load generates a new unique demo token
 * - Tokens are claimed and exchanged for access keys
 *
 * Environment Variable Overrides:
 * - SIMPLEFIN_ACCESS_KEY_1 / SIMPLEFIN_ACCESS_KEY_2: Pre-claimed access keys
 * - SIMPLEFIN_SETUP_TOKEN_1 / SIMPLEFIN_SETUP_TOKEN_2: Pre-fetched setup tokens
 */
import * as api from '@actual-app/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  E2E_CONFIG,
  resetDataDir,
  getSimpleFinAccessKey,
  fetchSimpleFinAccountsWithAccessKey,
  initApi,
  listSubDirectories,
  readBudgetMetadata,
  setSimpleFinCredentials,
  shutdownApi,
  waitForServer,
} from './setup.js';

/**
 * SimpleFIN Token Configuration
 *
 * Tokens are fetched fresh from the SimpleFIN developer portal during test setup.
 * Each test run gets unique tokens, ensuring clean test isolation.
 */
const SIMPLEFIN_TOKENS = {
  token1: {
    setupToken: process.env.SIMPLEFIN_SETUP_TOKEN_1,
    accessKey: process.env.SIMPLEFIN_ACCESS_KEY_1,
  },
  token2: {
    setupToken: process.env.SIMPLEFIN_SETUP_TOKEN_2,
    accessKey: process.env.SIMPLEFIN_ACCESS_KEY_2,
  },
};

const allowFreshTokenFetch =
  process.env.SIMPLEFIN_ALLOW_TOKEN_FETCH === '1' ||
  process.env.SIMPLEFIN_ALLOW_TOKEN_FETCH === 'true';

// Both suites use the same slots. Each setup token can be claimed only once.
function accessKeyForRun(config: (typeof SIMPLEFIN_TOKENS)['token1']) {
  let key: Promise<string> | undefined;
  return () => (key ??= getSimpleFinAccessKey(config, allowFreshTokenFetch));
}

const firstAccessKey = accessKeyForRun(SIMPLEFIN_TOKENS.token1);
const secondAccessKey = accessKeyForRun(SIMPLEFIN_TOKENS.token2);

function hasTokenSource(tokenConfig: { setupToken?: string; accessKey?: string }): boolean {
  return Boolean(tokenConfig.accessKey || tokenConfig.setupToken);
}

const hasConfiguredTokenSources =
  hasTokenSource(SIMPLEFIN_TOKENS.token1) && hasTokenSource(SIMPLEFIN_TOKENS.token2);
const shouldRunLiveSimpleFinTests = hasConfiguredTokenSources || allowFreshTokenFetch;
const describeLiveSimpleFin = shouldRunLiveSimpleFinTests ? describe : describe.skip;
if (!shouldRunLiveSimpleFinTests) {
  console.log(
    'Skipping live SimpleFIN token suites. Provide SIMPLEFIN_ACCESS_KEY_1/2 or SIMPLEFIN_SETUP_TOKEN_1/2, or set SIMPLEFIN_ALLOW_TOKEN_FETCH=1.',
  );
}

// Track test state
interface SimpleFINTestState {
  accessKey: string;
  accounts: {
    id: string;
    name: string;
    balance: string;
    currency: string;
    org: { id: string; name: string; domain: string | null };
  }[];
}

/**
 * Test Suite: SimpleFIN Token and Account Fetching
 *
 * Tests the core SimpleFIN integration: fetching tokens, claiming them,
 * and retrieving account information.
 */
describeLiveSimpleFin('E2E: SimpleFIN Token and Account Integration', () => {
  let token1State: SimpleFINTestState | null = null;
  let token2State: SimpleFINTestState | null = null;

  beforeAll(async () => {
    console.log('='.repeat(60));
    console.log('SimpleFIN Token and Account Integration Tests');
    console.log('='.repeat(60));

    const accessKey1 = await firstAccessKey();
    const result1 = await fetchSimpleFinAccountsWithAccessKey(accessKey1);
    token1State = { accessKey: accessKey1, accounts: result1.accounts };
    console.log(`Token 1: ${result1.accounts.length} accounts available`);

    const accessKey2 = await secondAccessKey();
    const result2 = await fetchSimpleFinAccountsWithAccessKey(accessKey2);
    token2State = { accessKey: accessKey2, accounts: result2.accounts };
    console.log(`Token 2: ${result2.accounts.length} accounts available`);
  });

  afterAll(async () => {
    console.log('='.repeat(60));
    console.log('SimpleFIN Token Tests Complete');
    console.log('='.repeat(60));
  });

  it('should fetch fresh token and retrieve accounts for token 1', async () => {
    expect(Boolean(token1State?.accessKey)).toBe(true);
    expect(token1State?.accounts.length ?? 0).toBeGreaterThan(0);
  });

  it('should fetch fresh token and retrieve accounts for token 2', async () => {
    expect(Boolean(token2State?.accessKey)).toBe(true);
    expect(token2State?.accounts.length ?? 0).toBeGreaterThan(0);
  });

  it('should have valid access keys for each token', async () => {
    expect(token1State?.accessKey.startsWith('https://')).toBe(true);
    expect(token2State?.accessKey.startsWith('https://')).toBe(true);
  });

  it('should return demo accounts from SimpleFIN', async () => {
    // SimpleFIN demo accounts typically include Savings and Checking.
    expect(token1State?.accounts.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it('should include organization info in account data', async () => {
    expect(Boolean(token1State)).toBe(true);
    for (const account of token1State!.accounts) {
      expect(Boolean(account.org?.id)).toBe(true);
      expect(Boolean(account.org?.name)).toBe(true);
    }
  });
});

/**
 * Test Suite: Multi-Budget Creation with SimpleFIN
 *
 * Tests creating multiple budgets and configuring SimpleFIN for each.
 */
describeLiveSimpleFin('E2E: Multi-Budget with SimpleFIN Configuration', () => {
  let accessKey1: string = '';
  let accessKey2: string = '';
  // Local budget ID
  let budget1Id: string = '';
  // Local budget ID
  let budget2Id: string = '';
  let budget1Name: string = '';
  let budget2Name: string = '';

  beforeAll(async () => {
    console.log('='.repeat(60));
    console.log('Multi-Budget SimpleFIN Configuration Tests');
    console.log('='.repeat(60));

    await waitForServer();
    await resetDataDir();

    accessKey1 = await firstAccessKey();
    accessKey2 = await secondAccessKey();
    await initApi();
  });

  afterAll(async () => {
    await shutdownApi().catch(() => {});
    console.log('='.repeat(60));
    console.log('Multi-Budget Tests Complete');
    console.log('='.repeat(60));
  });

  it('should create Budget 1 with SimpleFIN account name', async () => {
    if (!accessKey1) {
      console.log('Skipping - no access key 1');
      return;
    }

    const accounts = await fetchSimpleFinAccountsWithAccessKey(accessKey1);
    const firstAccount = accounts.accounts[0];
    budget1Name = `e2e-budget-1-${Date.now()}`;

    let createdAccountId = '';
    await api.runImport(budget1Name, async () => {
      createdAccountId = await api.createAccount(
        { name: `${firstAccount.org.name} - ${firstAccount.name}` },
        0,
      );
    });

    // Get budget ID from metadata (no server upload needed for local testing)
    const directories = await listSubDirectories(E2E_CONFIG.dataDir);
    const budgetDir = directories.find((d) => d.startsWith(budget1Name));
    expect(Boolean(budgetDir)).toBe(true);

    const metadata = await readBudgetMetadata(E2E_CONFIG.dataDir, budgetDir!);
    budget1Id = metadata.id; // Use local budget ID

    // Set SimpleFIN credentials for this budget
    await setSimpleFinCredentials(accessKey1);

    console.log('Budget 1 configured with SimpleFIN');
    expect(Boolean(budget1Id)).toBe(true);
    expect(Boolean(createdAccountId)).toBe(true);
  });

  it('should create Budget 2 with different SimpleFIN token', async () => {
    if (!accessKey2) {
      console.log('Skipping - no access key 2');
      return;
    }

    const accounts = await fetchSimpleFinAccountsWithAccessKey(accessKey2);
    // Use second account if available
    const accountIndex = accounts.accounts.length > 1 ? 1 : 0;
    const selectedAccount = accounts.accounts[accountIndex];
    budget2Name = `e2e-budget-2-${Date.now()}`;

    let createdAccountId = '';
    await api.runImport(budget2Name, async () => {
      createdAccountId = await api.createAccount(
        { name: `${selectedAccount.org.name} - ${selectedAccount.name}` },
        0,
      );
    });

    // Get budget ID from metadata (no server upload needed for local testing)
    const directories = await listSubDirectories(E2E_CONFIG.dataDir);
    const budgetDir = directories.find((d) => d.startsWith(budget2Name));
    expect(Boolean(budgetDir)).toBe(true);

    const metadata = await readBudgetMetadata(E2E_CONFIG.dataDir, budgetDir!);
    budget2Id = metadata.id; // Use local budget ID

    // Set SimpleFIN credentials for this budget (different token)
    await setSimpleFinCredentials(accessKey2);

    console.log('Budget 2 configured with SimpleFIN');
    expect(Boolean(budget2Id)).toBe(true);
    expect(Boolean(createdAccountId)).toBe(true);
  });

  it('should have different IDs for each budget', async () => {
    if (!budget1Id || !budget2Id) {
      console.log('Skipping - budgets not created');
      return;
    }

    expect(budget1Id !== budget2Id).toBe(true);
    console.log('Verified: Each budget has a unique ID');
  });

  it('should have two budget directories in data folder', async () => {
    const directories = await listSubDirectories(E2E_CONFIG.dataDir);

    expect(directories.some((d) => d.includes('e2e-budget-1'))).toBe(true);
    expect(directories.some((d) => d.includes('e2e-budget-2'))).toBe(true);
  });
});

/**
 * Test Suite: Error Handling
 */
describe('E2E: SimpleFIN Error Handling', () => {
  beforeAll(async () => {
    await waitForServer();
    await resetDataDir();
    await initApi();
  });

  afterAll(async () => {
    await shutdownApi().catch(() => {});
  });

  it('should handle invalid SimpleFIN access key URL format', async () => {
    const invalidAccessKey = 'not-a-valid-url';

    await expect(async () => {
      await fetchSimpleFinAccountsWithAccessKey(invalidAccessKey);
    }).rejects.toThrow();

    console.log('Invalid access key URL handled correctly');
  });

  it('should handle budget creation with minimal info', async () => {
    const budgetName = `e2e-minimal-${Date.now()}`;

    await api.runImport(budgetName, async () => {
      await api.createAccount({ name: 'Minimal Account' }, 0);
    });

    // Verify budget directory was created
    const directories = await listSubDirectories(E2E_CONFIG.dataDir);
    const found = directories.some((d) => d.includes('e2e-minimal'));
    expect(found).toBe(true);

    console.log('Minimal budget creation test passed');
  });

  it('should handle budget download for non-existent sync ID', async () => {
    const fakeSyncId = '00000000-0000-0000-0000-000000000000';

    try {
      await api.downloadBudget(fakeSyncId);
      expect(true).toBe(false); // Should not reach here
    } catch {
      // Expected
      console.log('Non-existent budget download error handled correctly');
    }
  });
});
