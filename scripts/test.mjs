// Each suite runs in a separate process. No access to the working test database or reports.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = mkdtempSync(join(tmpdir(), 'mtest-test-'));
try {
  for (const name of ['selftest', 'selftest-assets', 'selftest-data', 'selftest-replay', 'selftest-reliability', 'selftest-navigation', 'selftest-routes', 'selftest-coverage', 'selftest-history', 'selftest-quality', 'selftest-knowledge', 'selftest-adaptation', 'selftest-device-matrix', 'selftest-batch', 'selftest-sit', 'selftest-web', 'selftest-restore', 'selftest-studio', 'selftest-b01', 'selftest-b04', 'selftest-b04-live']) {
    const run = spawnSync(process.execPath, ['--experimental-strip-types', `scripts/${name}.mjs`], {
      stdio: 'inherit', env: {
        ...process.env,
        MTEST_TEAM_REMOTE:'', MTEST_TEAM_ROLE:'admin', MTEST_MEMBER:'Local', MTEST_OLLAMA_MODEL:'off',
        MTEST_ADB: join(process.cwd(), 'scripts', 'mock-adb.cmd'),
        MTEST_ASSETS_DIR: join(root, name, 'assets'),
        MTEST_DATA_FILE: join(root, name, 'testdata.yaml'),
        MTEST_REPORTS_DIR: join(root, name, 'reports'),
        MTEST_MOCK_STATE: join(root, name, 'state.json'),
      },
    });
    if (run.error) throw run.error;
    if (run.status !== 0) { process.exitCode = run.status ?? 1; break; }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
