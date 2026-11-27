import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

for (const secret of [undefined, '']) {
  test(`Neon auth initialization rejects ${secret === undefined ? 'missing' : 'empty'} cookie secret off Sites`, () => {
    const env: NodeJS.ProcessEnv = {...process.env, NODE_ENV:'production'};
    delete env.FACTORY_HOST;
    delete env.NEON_AUTH_SECRET;
    if (secret !== undefined) env.NEON_AUTH_SECRET=secret;
    const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',
      "await import('./src/lib/auth.ts')"],{env,encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/NEON_AUTH_SECRET environment variable is not set/);
  });
}
