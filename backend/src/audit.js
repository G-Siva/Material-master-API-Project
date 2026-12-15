import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

let stream = null;
if (config.auditFile) {
  fs.mkdirSync(path.dirname(path.resolve(config.auditFile)), { recursive: true });
  stream = fs.createWriteStream(config.auditFile, { flags: 'a', mode: 0o640 });
}

/** Writes one append-only JSON line per security-relevant event. */
export function audit(event) {
  const line = JSON.stringify({ ts: new Date().toISOString(), type: 'audit', ...event });
  process.stdout.write(line + '\n');
  if (stream) stream.write(line + '\n');
}

export function logError(message, err, extra = {}) {
  process.stderr.write(
    JSON.stringify({ ts: new Date().toISOString(), type: 'error', message, error: err?.message, status: err?.status, ...extra }) + '\n',
  );
}
