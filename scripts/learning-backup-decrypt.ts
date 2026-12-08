#!/usr/bin/env npx tsx
/**
 * Open a learning-data backup made by /api/cron/learning-backup.
 *
 *   npx tsx scripts/learning-backup-decrypt.ts learning/2026/2026-09-29.cfbk > backup.json
 *
 * Asks for the passphrase without showing it (or reads
 * LEARNING_BACKUP_PASSPHRASE if set). Prints a summary, and writes the snapshot
 * JSON to stdout when stdout is redirected to a file. The snapshot's `keys`
 * holds every fitobs:* key with its stored value, so restoring one is a SET
 * per key.
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { decryptSnapshot } from '../src/lib/learningBackup';

async function askHidden(prompt: string): Promise<string> {
  process.stderr.write(prompt);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: Boolean(process.stdin.isTTY) });
  (rl as unknown as { _writeToOutput: () => void })._writeToOutput = () => {}; // don't echo keystrokes
  const answer = await new Promise<string>((resolve) => rl.question('', resolve));
  rl.close();
  process.stderr.write('\n');
  return answer.trim();
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: npx tsx scripts/learning-backup-decrypt.ts <backup.cfbk> > backup.json');
    process.exit(1);
  }
  const passphrase = process.env.LEARNING_BACKUP_PASSPHRASE || (await askHidden('Passphrase: '));
  const snapshot = decryptSnapshot(fs.readFileSync(file), passphrase);
  const keys = Object.keys(snapshot.keys);
  const observations = keys.filter((k) => k.startsWith('fitobs:log:')).length;
  console.error(`✓ opened: taken ${snapshot.createdAt} · ${keys.length} keys (${observations} observations)`);
  if (process.stdout.isTTY) console.error('  Redirect stdout to a file (> backup.json) to save the data.');
  else process.stdout.write(JSON.stringify(snapshot, null, 2) + '\n');
}

main().catch((err) => {
  console.error(`✗ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
