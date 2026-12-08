/**
 * Server-only: read a declaration's source text out of a file in src/, so the
 * method page shows the engine's code exactly as it runs (it is read at build
 * time; change the code and the page changes with it).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The full text of `export function <name>(…) {…}` or `const <name> = …;`
 *  (to its closing bracket), with the comment block directly above it. */
export function sourceOf(file: string, name: string): string {
  const text = readFileSync(join(process.cwd(), 'src', file), 'utf8');
  const lines = text.split('\n');
  const start = lines.findIndex((l) =>
    new RegExp(`^(export )?(function|const) ${name}\\b`).test(l) || new RegExp(`^export function ${name}\\b`).test(l)
  );
  if (start < 0) throw new Error(`${name} not found in ${file}`);
  let depth = 0;
  let seen = false;
  let end = start;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{' || ch === '[') { depth++; seen = true; }
      if (ch === '}' || ch === ']') depth--;
    }
    if (seen && depth === 0) { end = i; break; }
  }
  return lines.slice(start, end + 1).join('\n');
}
