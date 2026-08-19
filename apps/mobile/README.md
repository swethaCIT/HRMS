# HRMS Mobile (Expo)

React Native app on **Expo SDK 57**, using the managed / Continuous Native
Generation workflow: there is no checked-in `android/` or `ios/` folder. Both are
generated from [`app.json`](app.json) by `expo prebuild`, so native config
(icons, splash, permissions, notification channel) is changed by editing
`app.json` — never by editing generated native files, which are overwritten.

## Getting started

```sh
npm install            # from the REPO ROOT — this is an npm workspace
npm run mobile         # or: cd apps/mobile && npx expo start
```

Then press `a` / `i`, or scan the QR code.

### Expo Go vs a development build

Everything works in **Expo Go except remote push notifications**, which Expo Go
dropped in SDK 53. The app already depends on `expo-dev-client`, so for push you
need a development build:

```sh
npx eas init                              # writes extra.eas.projectId into app.json
npx eas build --profile development -p android
```

`extra.eas.projectId` is deliberately **absent** from `app.json` until you run
`eas init`. Do not put a placeholder there: a non-empty but invalid id is
truthy, so the "not configured yet" guard in
[src/utils/pushNotifications.ts](src/utils/pushNotifications.ts) stops firing and
the app calls `getExpoPushTokenAsync` with a bogus id instead of quietly
skipping registration.

Build profiles live in [eas.json](eas.json) (`development`, `preview`,
`production`).

To build locally instead of on EAS:

```sh
npx expo prebuild --clean                 # regenerates android/ + ios/
npx expo run:android                      # needs Android SDK / Xcode installed
```

## Pointing the app at a backend

All endpoint configuration is in [src/config/env.ts](src/config/env.ts) — the
only place the backend host is defined.

- **Debug builds** talk to `10.0.2.2:3000` on Android (the emulator's alias for
  your machine) and `localhost:3000` on iOS. Testing on a physical device? Change
  `DEV_API_BASE_URL` to your machine's LAN address.
- **Release builds** use `PRODUCTION_API_BASE_URL`, which is **empty on purpose**.
  Release builds fail loudly while it is unset rather than silently talking to
  nothing. Set it to your deployed API (`https://…/api/v1`) before shipping.

## Checks

```sh
npx tsc --noEmit                          # types
npx jest                                  # tests
npx eslint .                              # lint
npx expo export --platform android        # verify the bundle builds, no device needed
```

## Two things that will confuse you otherwise

**`react-native` is declared in the repo-root `package.json`.** It looks
redundant — the app already depends on it. It is there to force npm to hoist
React Native to the root `node_modules`. Without it npm nests React Native under
`apps/mobile/node_modules` while hoisting `jest-expo` and
`@react-native/jest-preset` to the root; the hoisted preset then does a bare
`require('react-native')`, cannot see the nested copy, and every test fails at
config load with "please install @react-native/jest-preset". With the root entry
there is exactly one copy of React Native, resolvable from both places.

**Metro needs the monorepo wiring in [metro.config.js](metro.config.js).**
`watchFolders` and `resolver.nodeModulesPaths` point at the workspace root
because dependencies are hoisted there. Remove them and Metro cannot resolve
most of the app's imports.
