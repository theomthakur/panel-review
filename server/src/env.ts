// Loads app/.env (if present) before anything reads process.env.
// Values already set in the shell win over the file.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env');

if (fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}
