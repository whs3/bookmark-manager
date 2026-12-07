// Syntax-check every extension script and make sure the manifest is valid JSON.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ext = fileURLToPath(new URL('../extension/', import.meta.url));

for (const dir of [ext, join(ext, 'lib')]) {
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const { status } = spawnSync(process.execPath, ['--check', join(dir, name)], { stdio: 'inherit' });
    if (status !== 0) process.exit(1);
  }
}
JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
console.log('OK');
