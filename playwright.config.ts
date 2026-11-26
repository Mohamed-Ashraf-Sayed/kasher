import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Browser tests run a real build of the app against its own API and its own database.
const databaseUrl = readFileSync('apps/api/.env', 'utf8').match(/^DATABASE_URL="?([^"\n]+)"?/m)?.[1];
if (!databaseUrl) throw new Error('DATABASE_URL is missing from apps/api/.env');
const testDatabase = new URL(databaseUrl);
testDatabase.pathname += '_e2e';

export const API = 'http://localhost:4100';
export const WEB = 'http://localhost:3100';

export default defineConfig({
  testDir: 'e2e',
  // One browser at a time: the tests share one shop, like the staff do.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: WEB, locale: 'ar-EG', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  webServer: [
    {
      cwd: 'apps/api',
      command: 'node ../../e2e/prepare-db.mjs && npx tsx src/index.ts',
      url: `${API}/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: testDatabase.toString(),
        JWT_SECRET: 'e2e-secret-not-used-anywhere-else',
        PORT: '4100',
        WEB_ORIGIN: WEB,
        UPLOADS_DIR: path.join(tmpdir(), 'vero-e2e-uploads'),
      },
    },
    {
      cwd: 'apps/web',
      command: 'npx next build && npx next start -p 3100',
      url: `${WEB}/login`,
      timeout: 240_000,
      reuseExistingServer: false,
      env: { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_API_URL: API },
    },
  ],
});
