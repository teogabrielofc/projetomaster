const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('configure_endpoint supports an apktool app root without an app subdirectory', () => {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const scratchRoot = path.join(repoRoot, '.tmp');
  fs.mkdirSync(scratchRoot, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratchRoot, 'pm-configure-app-root-'));
  const smaliDir = path.join(root, 'smali', 'example');
  const assetsDir = path.join(root, 'assets');
  fs.mkdirSync(smaliDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(
    path.join(smaliDir, 'Api.smali'),
    'const-string v0, "__PROJETO_MASTER_SERVER_URL__"\nconst-string v1, "__PROJETO_MASTER_SERVER_HOST__"\n'
  );
  fs.writeFileSync(
    path.join(assetsDir, 'ServerAreaConfig.json'),
    JSON.stringify([{ ServerIP: '__PROJETO_MASTER_SERVER_URL__' }])
  );

  try {
    const result = spawnSync(
      'python3',
      [path.join(repoRoot, 'tools', 'configure_endpoint.py'), 'http://127.0.0.1:3000/', '--project-root', root],
      { encoding: 'utf8' }
    );

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(fs.readFileSync(path.join(smaliDir, 'Api.smali'), 'utf8'), /http:\/\/127\.0\.0\.1:3000/);
    assert.match(fs.readFileSync(path.join(smaliDir, 'Api.smali'), 'utf8'), /127\.0\.0\.1/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(assetsDir, 'ServerAreaConfig.json'), 'utf8'))[0].ServerIP, 'http://127.0.0.1:3000');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
