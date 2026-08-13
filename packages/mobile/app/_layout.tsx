import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerTitleStyle: { fontSize: 17 } }}>
        <Stack.Screen name="index" options={{ title: 'Slip' }} />
        <Stack.Screen name="scan" options={{ title: 'Body scan' }} />
        <Stack.Screen name="cart" options={{ title: 'Universal cart' }} />
        <Stack.Screen name="try-on" options={{ title: 'Try on' }} />
      </Stack>
    </>
  );
}
