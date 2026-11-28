import type { CapacitorConfig } from '@capacitor/cli';

const serverUrl = (process.env.CAPACITOR_SERVER_URL || '').trim();

const config: CapacitorConfig = {
  appId: 'com.prunelle.app',
  appName: 'PRUNELLE',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    ...(serverUrl ? { url: serverUrl, cleartext: false } : {}),
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
  },
  plugins: {
    FirebaseAuthentication: {
      // Native layer retrieves the Google idToken via Credential Manager, then JS SDK
      // calls signInWithCredential(auth, GoogleAuthProvider.credential(idToken)) so
      // Auth, Firestore persistent cache, and E2EE share one single persisted session.
      skipNativeAuth: true,
      providers: ['google.com'],
    },
  },
};

export default config;
