const { withMainActivity } = require('@expo/config-plugins');

const KOTLIN_IMPORT = 'import android.view.KeyEvent';
const KOTLIN_METHOD = `
  // Guards against a known React Native/Android framework NullPointerException
  // (ReactActivityDelegate.onKeyDown -> Objects.requireNonNull) that fires when
  // a key event (most often the on-screen keyboard's Enter/Go action) races the
  // Activity's React host being attached — e.g. typing the dev-server URL into
  // the Expo Dev Client launcher and pressing Enter right as it navigates away.
  override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
    return try {
      super.onKeyDown(keyCode, event)
    } catch (e: NullPointerException) {
      false
    }
  }
`;

/** Patches the generated MainActivity.kt to swallow that race instead of crashing. */
module.exports = function withKeyDownGuard(config) {
  return withMainActivity(config, (config) => {
    const { modResults } = config;
    if (modResults.language !== 'kt') {
      return config;
    }

    let contents = modResults.contents;

    if (!contents.includes(KOTLIN_IMPORT)) {
      contents = contents.replace(/^(package [^\n]+\n)/m, `$1\n${KOTLIN_IMPORT}\n`);
    }

    if (!contents.includes('fun onKeyDown')) {
      contents = contents.replace(/(class MainActivity[^{]*\{)/, `$1\n${KOTLIN_METHOD}`);
    }

    modResults.contents = contents;
    return config;
  });
};
