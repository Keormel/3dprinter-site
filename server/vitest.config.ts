import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

// Test env is loaded explicitly and overrides the shell, so tests never use real credentials.
const testEnv = parseEnv(readFileSync('.env.test', 'utf8')) as Record<string, string>;

export default defineConfig({
  test: {
    env: testEnv,
    globalSetup: ['tests/global-setup.ts'],
    include: ['tests/**/*.test.ts'],
    fileParallelism: false, // integration tests share one database
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
