const path = require('path');

// Expo CLI auto-detects the npm workspaces root (the repo root, since it has
// a `workspaces` field) and uses it as Metro's *server* root, which prefixes
// every bundle URL with "apps/mobile/". The dev-client's native loading
// interstitial (React Native's BundleDownloader requesting
// "_expo/loading.bundle") is not prefix-aware and always 404s under that
// mode, crashing the app on launch. Force the server root back to this app
// directory — must be set before requiring `expo/metro-config`, which reads
// it at import time.
process.env.EXPO_NO_METRO_WORKSPACE_ROOT = '1';

const { getDefaultConfig } = require('expo/metro-config');

/**
 * Metro configuration — monorepo aware.
 * Dependencies are hoisted to the repo-root node_modules, so Metro must
 * watch the workspace root and look there when resolving modules.
 * https://docs.expo.dev/guides/monorepos/
 *
 * @type {import('expo/metro-config').MetroConfig}
 */
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the whole monorepo so files in the root node_modules are served.
config.watchFolders = [workspaceRoot];
// Exclude native build output (Gradle/CMake dirs, some relocated to D: via
// junctions) from the file watcher — these aren't JS and churn/junction
// swaps here crash Metro's TreeFS watcher ("tracked as a non-empty directory").
config.resolver.blockList = [
  /[\\/]android[\\/](build|app[\\/](build|\.cxx))[\\/].*/,
  /[\\/]node_modules[\\/][^\\/]+[\\/]android[\\/](build|\.cxx)[\\/].*/,
];
// Resolve modules from the app's own node_modules first, then the hoisted root.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

module.exports = config;
