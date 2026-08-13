import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useRouter } from 'expo-router';

/**
 * Body scan.
 *
 * Loads the backend's `/scan` page — the same page the extension side panel
 * embeds. That is deliberate: MediaPipe Pose is a browser library, and rather
 * than porting it to React Native (native modules, no managed workflow) or
 * moving pose detection to the server (the body photo would have to be
 * uploaded), we run it in a WebView on the one screen that needs it.
 *
 * One pose implementation, no native modules, and the photo still never leaves
 * the device. After onboarding the app only ever *reads* the stored profile,
 * so it never needs pose again.
 */
export default function Scan() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const scanUrl = `${process.env['EXPO_PUBLIC_API_BASE_URL'] ?? 'http://localhost:8787'}/scan`;

  /** The scan page posts a completion message when the profile is saved. */
  function handleMessage(event: WebViewMessageEvent) {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        profileId?: string;
      };
      if (message.type === 'SLIP_SCAN_COMPLETE') {
        router.replace('/cart');
      }
    } catch {
      // Not one of ours — the page may log other things.
    }
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
        <Text style={styles.body}>
          Check that the backend is running and that EXPO_PUBLIC_API_BASE_URL points at it. On a
          physical device that must be your machine&apos;s LAN IP, not localhost.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebView
        source={{ uri: scanUrl }}
        style={styles.webview}
        // The scan page needs the camera, and asks for it itself.
        mediaCapturePermissionGrantType="grant"
        allowsInlineMediaPlayback
        onMessage={handleMessage}
        onLoadEnd={() => setLoading(false)}
        onError={() => setError('Could not load the scan page.')}
      />
      {loading && (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  webview: { flex: 1 },
  center: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  body: { fontSize: 14, opacity: 0.7, textAlign: 'center', lineHeight: 20 },
  error: { fontSize: 15, color: '#c0392b', textAlign: 'center' },
});
