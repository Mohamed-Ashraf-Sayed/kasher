import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { UPLOADS_DIR } from '../routes/products.js';

const run = promisify(execFile);
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR ?? 'backups');
const KEEP = 14;

export async function listBackups() {
  const names = await fs.readdir(BACKUP_DIR).catch(() => [] as string[]);
  const files = await Promise.all(
    names
      .filter((name) => name.endsWith('.dump'))
      .map(async (name) => {
        const stat = await fs.stat(path.join(BACKUP_DIR, name));
        return { name, size: stat.size, createdAt: stat.mtime };
      }),
  );
  return files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/**
 * Dump the database (pg_dump custom format) and archive the uploaded pictures next to it.
 * Restore with: pg_restore --clean --dbname=<url> <file>.dump
 */
export async function createBackup() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dumpFile = path.join(BACKUP_DIR, `vero-${stamp}.dump`);
  // pg_dump does not understand Prisma's ?schema= suffix.
  const url = (process.env.DATABASE_URL ?? '').split('?')[0];
  await run('pg_dump', ['--format=custom', `--file=${dumpFile}`, `--dbname=${url}`]);

  const hasUploads = await fs.stat(UPLOADS_DIR).then(() => true, () => false);
  if (hasUploads) {
    await run('tar', ['-czf', path.join(BACKUP_DIR, `vero-${stamp}-uploads.tar.gz`), '-C', path.dirname(UPLOADS_DIR), path.basename(UPLOADS_DIR)]);
  }

  const backups = await listBackups();
  for (const old of backups.slice(KEEP)) {
    await fs.rm(path.join(BACKUP_DIR, old.name), { force: true });
    await fs.rm(path.join(BACKUP_DIR, old.name.replace('.dump', '-uploads.tar.gz')), { force: true });
  }
  return (await listBackups())[0];
}

/** One backup a day, checked hourly so a server that was off overnight still catches up. */
export async function backupIfDue() {
  const [latest] = await listBackups();
  if (!latest || Date.now() - latest.createdAt.getTime() > 24 * 60 * 60 * 1000) await createBackup();
}
