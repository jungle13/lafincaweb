import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const rootDir = process.cwd();
const localKeyPath = path.join(rootDir, 'src-tauri', '.tauri-signing.key');

const env = { ...process.env };
const extraArgs = process.argv.slice(2);

if (!env.TAURI_SIGNING_PRIVATE_KEY && fs.existsSync(localKeyPath)) {
  const keyContent = fs.readFileSync(localKeyPath, 'utf8').trim();
  if (keyContent) {
    env.TAURI_SIGNING_PRIVATE_KEY = keyContent;
    if (typeof env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD === 'undefined') {
      env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '';
    }
    console.log('[ELIANA Build] Llave local detectada en src-tauri/.tauri-signing.key -> firmando instalador automáticamente.');
  }
}

if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  console.log('[ELIANA Build] Sin llave privada local; compilando instalador sin artefactos .sig.');
  extraArgs.push('--config', JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
}

const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(cmd, ['--yes', '@tauri-apps/cli@^2', 'build', ...extraArgs], {
  cwd: rootDir,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
