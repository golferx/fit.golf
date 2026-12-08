import { NextRequest, NextResponse } from 'next/server';
import { hasBearer } from '@/lib/safeEqual';
import { backupPath, decryptSnapshot, encryptSnapshot, putRepoFile, readLearningKeys, type RawKvReader } from '@/lib/learningBackup';
import { getRawKv } from '@/lib/kv';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Same reason as the retention job: without this Next caches the store's
// replies inside a GET handler and the backup would copy stale data.
export const fetchCache = 'force-no-store';
export const maxDuration = 60;

/**
 * Daily encrypted backup of the anonymized learning dataset (schedule:
 * vercel.json `crons`). Secured by CRON_SECRET like the retention job.
 *
 * Copies every fitobs:* key, encrypts the snapshot with
 * LEARNING_BACKUP_PASSPHRASE, checks the file opens again, then commits it to
 * LEARNING_BACKUP_REPO as learning/<year>/<date>.cfbk. A re-run on the same day
 * replaces that day's file. See src/lib/learningBackup.ts for the format.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured — refusing to run.' }, { status: 500 });
  }
  if (!hasBearer(req, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const repo = process.env.LEARNING_BACKUP_REPO;
  const token = process.env.LEARNING_BACKUP_GITHUB_TOKEN;
  const passphrase = process.env.LEARNING_BACKUP_PASSPHRASE;
  if (!repo || !token || !passphrase) {
    return NextResponse.json(
      { error: 'Set LEARNING_BACKUP_REPO, LEARNING_BACKUP_GITHUB_TOKEN and LEARNING_BACKUP_PASSPHRASE.' },
      { status: 500 },
    );
  }
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    return NextResponse.json({ error: 'KV not configured.' }, { status: 500 });
  }

  try {
    const keys = await readLearningKeys((await getRawKv()) as unknown as RawKvReader);
    const count = Object.keys(keys).length;
    if (!count) {
      // Older backups stay the newest ones instead of being followed by an empty file.
      return NextResponse.json({ error: 'No learning data found; refusing to write an empty backup.' }, { status: 500 });
    }

    const now = new Date();
    const file = encryptSnapshot({ format: 'clubfit-learning-backup', version: 1, createdAt: now.toISOString(), keys }, passphrase);
    if (Object.keys(decryptSnapshot(file, passphrase).keys).length !== count) {
      throw new Error('the encrypted file did not open back to the same data');
    }

    const path = backupPath(now);
    const commit = await putRepoFile({ repo, token, path, content: file, message: `Learning backup ${now.toISOString().slice(0, 10)}` });
    return NextResponse.json({ ok: true, path, keys: count, bytes: file.length, commit });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`learning-backup failed: ${message}`);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
