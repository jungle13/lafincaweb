const RAW_DEFAULT_CLOUD_ORIGIN = 'https://eliana-pos.vercel.app';

export const DEFAULT_CLOUD_ORIGIN = (
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_APP_URL?.trim()) ||
  RAW_DEFAULT_CLOUD_ORIGIN
).replace(/\/+$/, '');
