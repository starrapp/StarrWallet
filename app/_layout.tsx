/**
 * Root Layout
 *
 * Main app layout with navigation structure.
 */

// Polyfills must be imported first
import '@/polyfills';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { View, StyleSheet } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '@/contexts';
import { AuthGate } from '@/components';
import { IncomingPaymentOverlay } from '@/components/wallet';
import { initSentry, wrapRoot } from '@/services/logging';
import { useWalletStore } from '@/stores/walletStore';

initSentry();

// Keep splash screen visible while we load resources
SplashScreen.preventAutoHideAsync();

function RootLayoutInner() {
  const { colors: themeColors, isDark } = useTheme();
  const incomingPayment = useWalletStore((state) => state.incomingPayment);
  const bitcoinUnit = useWalletStore((state) => state.settings.bitcoinUnit);
  const dismissIncomingPayment = useWalletStore((state) => state.dismissIncomingPayment);

  return (
    <AuthGate>
      <View style={[styles.container, { backgroundColor: themeColors.background.primary }]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: themeColors.background.primary },
            animation: 'fade',
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen
            name="onboarding"
            options={{ animation: 'slide_from_bottom' }}
          />
          <Stack.Screen
            name="send"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="receive"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="scan"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'fullScreenModal',
            }}
          />
          <Stack.Screen
            name="lightning-address"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="delete-wallet"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="buy"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="send-stablecoin"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="lnurl-withdraw"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="lnurl-auth"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen name="chat/[pubkey]" />
          <Stack.Screen
            name="chat-new"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="chat-id"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="contacts"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="contact-edit"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen name="settings" />
          <Stack.Screen
            name="pos"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="pos-charge"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="pos-items"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="pos-item-edit"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="pos-sales"
            options={{
              animation: 'slide_from_bottom',
              presentation: 'modal',
            }}
          />
          <Stack.Screen
            name="payment/[id]"
            options={{
              animation: 'slide_from_right',
            }}
          />
        </Stack>
        <IncomingPaymentOverlay
          payment={incomingPayment}
          currency={bitcoinUnit}
          onDismiss={dismissIncomingPayment}
        />
      </View>
    </AuthGate>
  );
}

function RootLayout() {
  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        <ThemeProvider>
          <RootLayoutInner />
        </ThemeProvider>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}

export default wrapRoot(RootLayout);

const styles = StyleSheet.create({
  container: { flex: 1 },
});

