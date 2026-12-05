// Runs every ui/*.test.mjs with Node's test runner.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const directory = fileURLToPath(new URL('../ui/', import.meta.url));
const files = readdirSync(directory).filter((file) => file.endsWith('.test.mjs')).sort().map((file) => join(directory, file));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', windowsHide: true });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
