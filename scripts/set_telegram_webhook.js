const fs = require('fs');
const path = require('path');
const envContent = fs.readFileSync('.env.local', 'utf8');
let token = '';
let appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
for (const line of envContent.split(/\r?\n/)) {
  if (line.startsWith('TELEGRAM_BOT_TOKEN=')) token = line.split('=')[1].trim();
  if (!appUrl && line.startsWith('NEXT_PUBLIC_APP_URL=')) appUrl = line.split('=')[1].trim();
}
if (!appUrl) {
  const cloudOriginSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'cloudOrigin.ts'), 'utf8');
  const match = cloudOriginSrc.match(/RAW_DEFAULT_CLOUD_ORIGIN\s*=\s*'([^']+)'/);
  appUrl = match ? match[1] : '';
}
appUrl = appUrl.replace(/\/+$/, '');

async function setWebhook() {
  const webhookUrl = `${appUrl}/api/telegram/webhook`;
  const url = 'https://api.telegram.org/bot' + token + '/setWebhook?url=' + encodeURIComponent(webhookUrl);
  const res = await fetch(url);
  const data = await res.json();
  console.log('SET WEBHOOK RESULT:', data);

  const infoRes = await fetch('https://api.telegram.org/bot' + token + '/getWebhookInfo');
  const infoData = await infoRes.json();
  console.log('NEW WEBHOOK INFO:', infoData);
}
setWebhook();
