// Runs the API tests against a separate database (<name>_test), created and migrated on the fly.
// The real database is never touched.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const envFile = readFileSync(new URL('../.env', import.meta.url), 'utf8');
const databaseUrl = envFile.match(/^DATABASE_URL="?([^"\n]+)"?/m)?.[1];
if (!databaseUrl) throw new Error('DATABASE_URL is missing from apps/api/.env');

const url = new URL(databaseUrl);
const testDatabase = `${url.pathname.slice(1)}_test`;
url.pathname = `/${testDatabase}`;

const env = {
  ...process.env,
  DATABASE_URL: url.toString(),
  JWT_SECRET: 'test-secret-not-used-anywhere-else',
  UPLOADS_DIR: path.join(tmpdir(), 'vero-test-uploads'),
};

try {
  execFileSync('createdb', [testDatabase], { stdio: 'ignore' });
} catch {
  // Already exists.
}
execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'], { env, stdio: 'ignore' });

const result = spawnSync('npx', ['tsx', '--test', '--test-concurrency=1', 'test/api.test.ts'], { env, stdio: 'inherit' });
process.exit(result.status ?? 1);
