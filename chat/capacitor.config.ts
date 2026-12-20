import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.stevemoon.next',
  appName: 'NEXT',
  webDir: 'dist',
  server: {
    // All API calls go to the Tailscale backend
    url: 'https://1902025.tailf310a4.ts.net',
    cleartext: false,
  },
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
