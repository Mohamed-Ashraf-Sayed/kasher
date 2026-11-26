// Creates and seeds the database the browser tests run against (<name>_e2e). Never the real one.
import { execFileSync } from 'node:child_process';

const url = new URL(process.env.DATABASE_URL);
if (!url.pathname.endsWith('_e2e')) throw new Error('Refusing to prepare a database that is not *_e2e');
try {
  execFileSync('createdb', [url.pathname.slice(1)], { stdio: 'ignore' });
} catch {
  // Already exists.
}
const options = { env: process.env, stdio: 'inherit' };
execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss'], options);
execFileSync('npx', ['tsx', 'prisma/seed.ts'], options);
