import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.canvaseditor.app',
  appName: 'Canvas Editor',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
};

export default config;
