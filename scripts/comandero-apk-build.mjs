import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const keystorePath = path.join(androidDir, 'eliana-release.jks');
const keystorePropsPath = path.join(androidDir, 'keystore.properties');
const releaseApkPath = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const publicDownloadsDir = path.join(rootDir, 'public', 'downloads');
const targetApkPath = path.join(publicDownloadsDir, 'eliana-comandero-latest.apk');

function ensureKeystore() {
  if (fs.existsSync(keystorePath) && fs.existsSync(keystorePropsPath)) {
    console.log('[comandero:build:apk] Keystore de release existente detectado.');
    return;
  }

  const storePass = 'ElianaPos2026!';
  const keyAlias = 'eliana-comandero';

  if (!fs.existsSync(keystorePath)) {
    console.log('[comandero:build:apk] Generando android/eliana-release.jks con keytool...');
    execSync(
      `keytool -genkeypair -v -keystore "${keystorePath}" -alias "${keyAlias}" -keyalg RSA -keysize 2048 -validity 10000 -storepass "${storePass}" -keypass "${storePass}" -dname "CN=Eliana POS, OU=Comandero, O=La Finca, L=Bogota, S=Cundinamarca, C=CO"`,
      { stdio: 'inherit' }
    );
  }

  if (!fs.existsSync(keystorePropsPath)) {
    const propsContent = [
      'storeFile=eliana-release.jks',
      `storePassword=${storePass}`,
      `keyAlias=${keyAlias}`,
      `keyPassword=${storePass}`,
      '',
    ].join('\n');
    fs.writeFileSync(keystorePropsPath, propsContent, 'utf8');
    console.log('[comandero:build:apk] Archivo android/keystore.properties generado.');
  }
}

function main() {
  ensureKeystore();

  console.log('[comandero:build:apk] Sincronizando UI Web en Capacitor Android...');
  execSync('npm run comandero:sync:android', { cwd: rootDir, stdio: 'inherit' });

  console.log('[comandero:build:apk] Compilando APK Release firmado (V1+V2)...');
  const gradleCmd = process.platform === 'win32' ? 'gradlew.bat assembleRelease' : './gradlew assembleRelease';
  execSync(gradleCmd, { cwd: androidDir, stdio: 'inherit' });

  if (!fs.existsSync(releaseApkPath)) {
    throw new Error(`No se encontró el APK generado en ${releaseApkPath}`);
  }

  fs.mkdirSync(publicDownloadsDir, { recursive: true });
  fs.copyFileSync(releaseApkPath, targetApkPath);
  console.log(`[comandero:build:apk] APK copiado exitosamente a ${targetApkPath}`);
}

main();
