import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, existsSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('production without durable storage refuses filesystem reads and creates no workspace file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-storage-gate-'));
  const file = join(directory, 'workspace.json');
  try {
    const env: NodeJS.ProcessEnv = {...process.env, NODE_ENV: 'production', FACTORY_DATA_PATH: file};
    delete env.DATABASE_URL;
    delete env.FACTORY_HOST;
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import {getProjects} from './src/lib/factory/repository.ts';
      await assert.rejects(getProjects(), /durable storage/i);
    `], {env, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(existsSync(file), false);
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
