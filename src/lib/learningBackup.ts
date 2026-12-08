import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

/**
 * Encrypted backups of the anonymized learning dataset (every `fitobs:*` key).
 *
 * A daily job (src/app/api/cron/learning-backup) copies the keys into a
 * snapshot, gzips it, encrypts it with LEARNING_BACKUP_PASSPHRASE and commits
 * the file to the private repository named in LEARNING_BACKUP_REPO. Without the
 * passphrase a backup cannot be read, by GitHub or anyone else.
 *
 * File format, version 1:
 *   "CFBK"  4 bytes   magic
 *   0x01    1 byte    format version
 *   salt    16 bytes  scrypt salt (N=2^15, r=8, p=1 → 32-byte key)
 *   iv      12 bytes  AES-256-GCM nonce
 *   data    n bytes   AES-256-GCM ciphertext of gzip(JSON snapshot)
 *   tag     16 bytes  GCM auth tag (also covers magic + version)
 *
 * Open one with: npx tsx scripts/learning-backup-decrypt.ts <file>
 */

export interface LearningSnapshot {
  format: 'clubfit-learning-backup';
  version: 1;
  createdAt: string;
  /** Every fitobs:* key and its value exactly as stored. */
  keys: Record<string, string>;
}

const MAGIC = Buffer.from('CFBK');
const VERSION = 1;
const HEADER = Buffer.concat([MAGIC, Buffer.from([VERSION])]);
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const deriveKey = (passphrase: string, salt: Buffer) => scryptSync(passphrase, salt, 32, SCRYPT);

export function encryptSnapshot(snapshot: LearningSnapshot, passphrase: string): Buffer {
  if (!passphrase) throw new Error('passphrase required');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  cipher.setAAD(HEADER);
  const data = Buffer.concat([cipher.update(gzipSync(JSON.stringify(snapshot))), cipher.final()]);
  return Buffer.concat([HEADER, salt, iv, data, cipher.getAuthTag()]);
}

export function decryptSnapshot(file: Buffer, passphrase: string): LearningSnapshot {
  const start = HEADER.length + SALT_BYTES + IV_BYTES;
  if (file.length < start + TAG_BYTES || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('not a clubfit learning backup');
  }
  if (file[MAGIC.length] !== VERSION) throw new Error(`unsupported backup format version ${file[MAGIC.length]}`);
  const salt = file.subarray(HEADER.length, HEADER.length + SALT_BYTES);
  const iv = file.subarray(HEADER.length + SALT_BYTES, start);
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  decipher.setAAD(HEADER);
  decipher.setAuthTag(file.subarray(file.length - TAG_BYTES));
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(start, file.length - TAG_BYTES)), decipher.final()]);
  } catch {
    throw new Error('wrong passphrase, or the file is damaged');
  }
  return JSON.parse(gunzipSync(plain).toString('utf8')) as LearningSnapshot;
}

/** Where a backup taken at `at` lives in the repo: learning/2026/2026-09-29.cfbk */
export function backupPath(at: Date): string {
  const day = at.toISOString().slice(0, 10);
  return `learning/${day.slice(0, 4)}/${day}.cfbk`;
}

/** The KV calls the backup needs, on a client that returns raw strings. */
export interface RawKvReader {
  scan(cursor: string | number, opts: { match: string; count: number }): Promise<[string | number, string[]]>;
  mget(...keys: string[]): Promise<(string | null)[]>;
  type(key: string): Promise<string>;
}

/**
 * Read every fitobs:* key. Values stay exactly as stored so a restore is a
 * plain SET per key. Anything that isn't a string key stops the backup rather
 * than being skipped, so a future change to the storage can't silently drop
 * data from it.
 */
export async function readLearningKeys(kv: RawKvReader): Promise<Record<string, string>> {
  const names = new Set<string>();
  let cursor: string | number = '0';
  do {
    const [next, batch]: [string | number, string[]] = await kv.scan(cursor, { match: 'fitobs:*', count: 1000 });
    batch.forEach((k) => names.add(k));
    cursor = next;
  } while (String(cursor) !== '0');

  const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const out: Record<string, string> = {};
  for (let i = 0; i < sorted.length; i += 500) {
    const chunk = sorted.slice(i, i + 500);
    const values = await kv.mget(...chunk);
    for (let j = 0; j < chunk.length; j++) {
      const value = values[j];
      if (value != null) {
        out[chunk[j]] = typeof value === 'string' ? value : JSON.stringify(value);
        continue;
      }
      const type = await kv.type(chunk[j]);
      if (type !== 'none') throw new Error(`${chunk[j]} is a ${type}, not a string; the backup only knows how to copy strings`);
      // 'none': deleted between the scan and the read, nothing to copy
    }
  }
  return out;
}

/** Create or replace one file in a GitHub repository. Returns the commit sha. */
export async function putRepoFile(opts: {
  repo: string;
  token: string;
  path: string;
  content: Buffer;
  message: string;
}): Promise<string> {
  const url = `https://api.github.com/repos/${opts.repo}/contents/${opts.path}`;
  const headers = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'fitgolf-learning-backup',
  };
  // A second run on the same day replaces that day's file, which needs its sha.
  const existing = await fetch(url, { headers, cache: 'no-store' });
  let sha: string | undefined;
  if (existing.ok) sha = ((await existing.json()) as { sha?: string }).sha;
  else if (existing.status !== 404) throw new Error(`GitHub ${existing.status} reading ${opts.path}`);

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    cache: 'no-store',
    body: JSON.stringify({ message: opts.message, content: opts.content.toString('base64'), ...(sha ? { sha } : {}) }),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} writing ${opts.path}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { commit?: { sha?: string } }).commit?.sha ?? '';
}
