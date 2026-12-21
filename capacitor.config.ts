import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.voney.twa',
  appName: 'Voney',
  webDir: 'capacitor-web',
  // Keep SSR on Vercel — Capacitor loads live URL with a local error fallback.
  // `next export` is incompatible with Server Actions, src/proxy.ts,
  // @supabase/ssr cookies, and Drizzle withAuthDb (:6543).
  server: {
    url: 'https://voney-money-manager.vercel.app',
    cleartext: false,
    errorPath: 'offline.html',
  },
  plugins: {
    SplashScreen: { launchShowDuration: 300, backgroundColor: '#FFFFFF' },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
