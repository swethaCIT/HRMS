import React from 'react';
import { StatusBar } from 'react-native';
import { Provider } from 'react-redux';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { store } from './src/store';
import AppNavigator from './src/navigation/AppNavigator';

/**
 * `flex: 1` is required here — without it the root view collapses to zero
 * height and the app renders blank. The prop is passed through to the
 * underlying View at runtime, but this version of react-native-gesture-handler
 * omits `style` from its published prop types, so the cast keeps the styling
 * while satisfying the compiler.
 */
const RootView = GestureHandlerRootView as React.ComponentType<
  React.PropsWithChildren<{ style?: { flex: number } }>
>;

export default function App() {
  return (
    <RootView style={{ flex: 1 }}>
      <Provider store={store}>
        <SafeAreaProvider>
          <StatusBar barStyle="dark-content" backgroundColor="#fff" />
          <AppNavigator />
        </SafeAreaProvider>
      </Provider>
    </RootView>
  );
}
