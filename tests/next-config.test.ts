import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('Next.js loads the production configuration without suppressing type errors', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import configModule from 'next/dist/server/config.js';
    const loadConfig = configModule.default || configModule;
    const config = await loadConfig('phase-production-build', process.cwd());
    if (config.typescript.ignoreBuildErrors !== false) throw new Error('Type checks must remain enabled');
    if (config.distDir !== '.next-native') throw new Error('Native Next must not overwrite vinext generated types');
  `], {encoding: 'utf8', env: {...process.env, NODE_ENV: 'production'}});
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
