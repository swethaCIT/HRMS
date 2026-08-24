import Constants from 'expo-constants';

/* ════════════════════════════════════════════════════════
   API endpoint configuration.

   This file is the ONLY place the backend host is defined. It previously lived
   inline in services/api.ts as `http://10.0.2.2:3000/api/v1`, which is the
   Android emulator's alias for the host machine — meaning the app could not
   reach a backend from a real device, from iOS at all (ATS blocks cleartext),
   or from a signed release build (cleartext is disabled for non-debuggable
   builds by the RN gradle plugin).
   ════════════════════════════════════════════════════════ */

/**
 * The dev machine's LAN IP as seen by the Expo dev server itself (e.g.
 * "192.168.1.10:8081"), so a physical device always talks to whatever host it
 * already reached to load the JS bundle — instead of a hand-typed IP going
 * stale every time the dev machine's network/DHCP lease changes.
 */
const PACKAGER_HOST = Constants.expoConfig?.hostUri?.split(':')?.[0];

/**
 * ⚠️ SET THIS BEFORE SHIPPING A RELEASE BUILD.
 *
 * Must be an `https://` URL reachable from a real device — the deployed API,
 * e.g. 'https://hrms-api.yourcompany.com/api/v1'.
 *
 * Left empty deliberately: a wrong-but-plausible default is worse than none,
 * because the app would appear to work while talking to nothing. While this is
 * empty, release builds fail loudly (see `assertApiConfigured`) instead of
 * silently falling back to offline demo data.
 */
export const PRODUCTION_API_BASE_URL = '';

/**
 * Debug builds talk to a backend on the developer's machine, via the LAN IP so
 * this also works from a real device over Expo Go (10.0.2.2/localhost only
 * resolve on an emulator/simulator on the same host). Derived from the Expo
 * dev server's own host when available (PACKAGER_HOST), since that's always
 * correct for whichever machine/network actually served the bundle; this
 * fallback IP is only used if that lookup fails (e.g. a standalone build).
 */
export const DEV_API_BASE_URL = `http://${PACKAGER_HOST ?? '192.168.1.10'}:3001/api/v1`;

export const API_BASE_URL = __DEV__ ? DEV_API_BASE_URL : PRODUCTION_API_BASE_URL;

/** True once a real production host has been configured. */
export const isApiConfigured = !!API_BASE_URL;

/**
 * Whether unauthenticated "demo mode" fallbacks are permitted. Debug only —
 * in a release build a network failure must surface as an error, never as a
 * signed-in session (see authSlice).
 */
export const ALLOW_DEMO_FALLBACK = __DEV__;

/**
 * Shown instead of a silent failure when someone ships a release build without
 * setting PRODUCTION_API_BASE_URL.
 */
export const API_NOT_CONFIGURED_MESSAGE =
  'This build has no API server configured. Set PRODUCTION_API_BASE_URL in src/config/env.ts and rebuild.';
