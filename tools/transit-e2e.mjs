import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, isAbsolute, join } from 'node:path';

const require = createRequire(import.meta.url);
const env = { ...process.env, RUN_TRANSIT_E2E: 'true' };

// Windows installs often expose only Git's cmd directory. Find the same
// streaming unzip used by local.ps1 before waiting for application readiness.
if (process.platform === 'win32') {
  const key =
    Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path';
  const dirs = (env[key] ?? '')
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .filter(isAbsolute);
  const has = (dir, exe) => {
    try {
      return statSync(join(dir, exe), { throwIfNoEntry: false })?.isFile();
    } catch {
      // Inaccessible PATH entries should not hide later installations.
      return false;
    }
  };
  if (!dirs.some((dir) => has(dir, 'unzip.exe'))) {
    const gitTools = dirs
      .filter((dir) => has(dir, 'git.exe'))
      .map((dir) => {
        const nested = /[\\/]mingw(?:32|64)[\\/]bin[\\/]?$/i.test(dir);
        return join(dir, nested ? '../..' : '..', 'usr', 'bin');
      })
      .find((dir) => has(dir, 'unzip.exe'));
    if (!gitTools) {
      console.error(
        'Transit tests require unzip.exe. Install Git for Windows or add unzip.exe to PATH, then retry.'
      );
      process.exit(1);
    }
    env[key] += delimiter + gitTools;
  }
}

const result = spawnSync(
  process.execPath,
  [
    require.resolve('jest/bin/jest'),
    'tests/server.tests/rest.tests/transitAPI.rest.test.ts',
    '--runInBand',
    '--detectOpenHandles',
    '--coverageDirectory=.coverage/rest-transitAPI'
  ],
  { stdio: 'inherit', env }
);
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
