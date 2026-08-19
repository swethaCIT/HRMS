module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      // Tooling that runs in Node, not in the app bundle: the asset generator
      // and the Jest setup file. @react-native's config assumes a React Native
      // runtime, so `Buffer`/`require`/`module` and the Jest globals are
      // undeclared there and every use reads as a no-undef error.
      files: ['jest.setup.js', 'jest.config.js', 'metro.config.js', 'babel.config.js', 'assets/*.js'],
      env: { node: true, jest: true },
    },
  ],
};
