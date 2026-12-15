import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const DEFAULT_GITHUB_APK_URL =
  'https://github.com/jungle13/lafincaweb/releases/download/comandero-apk-latest/ELIANA-Comandero.apk';

export async function GET() {
  const localApkPath = path.join(process.cwd(), 'public', 'downloads', 'eliana-comandero-latest.apk');

  if (fs.existsSync(localApkPath)) {
    const fileBuffer = fs.readFileSync(localApkPath);
    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="eliana-comandero-latest.apk"',
        'Content-Length': String(fileBuffer.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  }

  const redirectTarget = process.env.ELIANA_ANDROID_APK_URL?.trim() || DEFAULT_GITHUB_APK_URL;
  return NextResponse.redirect(redirectTarget, 302);
}
