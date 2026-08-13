import { CameraView, useCameraPermissions } from 'expo-camera';
import { Pressable, StyleSheet, Text, View } from 'react-native';

/**
 * Body scan.
 *
 * Captures a full-body photo, runs pose detection on-device, and sends only the
 * landmarks to the backend. The photo itself is never uploaded — see
 * `lib/pose.ts` for the outstanding decision on which pose runtime to use here.
 *
 * TODO(mobile): capture → detectPose → POST /fit with landmarks + heightCm,
 * plus a framing guide overlay. A badly framed shot yields confidently wrong
 * measurements, which is worse than refusing the capture.
 */
export default function Scan() {
  const [permission, requestPermission] = useCameraPermissions();

  if (!permission) {
    return (
      <View style={styles.center}>
        <Text>Checking camera permission…</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>
          Slip needs the camera to build your body profile. The photo stays on your device.
        </Text>
        <Pressable style={styles.button} onPress={() => void requestPermission()}>
          <Text style={styles.buttonText}>Grant camera access</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView style={styles.camera} facing="front" />
      <View style={styles.controls}>
        <Text style={styles.body}>Stand back so your whole body is in frame.</Text>
        <Pressable style={styles.button}>
          <Text style={styles.buttonText}>Capture (not implemented)</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  camera: { flex: 1 },
  controls: { padding: 24, gap: 12 },
  body: { fontSize: 15, opacity: 0.75, textAlign: 'center', lineHeight: 22 },
  button: {
    borderWidth: 1,
    borderColor: '#888',
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  buttonText: { fontSize: 16 },
});
