import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.elianapos.comandero',
  appName: 'ELIANA Comandero',
  webDir: 'dist-comandero',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
