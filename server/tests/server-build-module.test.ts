import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const repoRoot = path.resolve(__dirname, '../..');

describe('Server Build CJS/ESM Module Boundary', () => {
  it('preserves root ESM while configuring CommonJS server build output', () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    const tsconfigServer = JSON.parse(readFileSync(path.join(repoRoot, 'tsconfig.server.json'), 'utf8'));

    expect(pkg.type).toBe('module');
    expect(pkg.scripts['server:start']).toBe('node dist/server/index.js');
    expect(pkg.scripts['server:build']).toContain('dist/server/package.json');
    expect(tsconfigServer.compilerOptions.module).toBe('CommonJS');
    expect(tsconfigServer.compilerOptions.outDir).toBe('./dist/server');
  });

  it('emits dist/server/package.json with type=commonjs and loads compiled modules under Node', () => {
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'server:build'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });

    const distServerDir = path.join(repoRoot, 'dist', 'server');
    const distServerPkgPath = path.join(distServerDir, 'package.json');
    const distServerIndexPath = path.join(distServerDir, 'index.js');

    expect(existsSync(distServerIndexPath)).toBe(true);
    expect(existsSync(distServerPkgPath)).toBe(true);

    const distPkg = JSON.parse(readFileSync(distServerPkgPath, 'utf8'));
    expect(distPkg.type).toBe('commonjs');

    // Verify Node executes compiled CommonJS module without "exports is not defined in ES module scope"
    const output = execFileSync(
      process.execPath,
      [
        '-e',
        "const sec = require('./dist/server/config/security.js'); const opts = sec.buildHelmetOptions('production', 'https://app.innowit.co.ke'); if (!opts.contentSecurityPolicy) process.exit(1); console.log('CJS_LOAD_OK');",
      ],
      { cwd: repoRoot, encoding: 'utf8' }
    );
    expect(output.trim()).toBe('CJS_LOAD_OK');
  });
});
