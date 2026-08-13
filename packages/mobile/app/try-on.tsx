import { Image, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

/**
 * Try-on result.
 *
 * Renders the VTO image the backend produced. All YouCam calls happen server
 * side — this screen only ever sees a finished image URL.
 *
 * TODO(mobile): poll `api.getTryOn(taskId)` until terminal, show progress, and
 * handle the failed state. `/vto` returns 202 with a pending task, so arriving
 * here with a taskId and no image yet is the normal case, not an error.
 */
export default function TryOn() {
  const { imageUrl } = useLocalSearchParams<{ imageUrl?: string }>();

  return (
    <View style={styles.container}>
      {imageUrl ? (
        <Image source={{ uri: imageUrl }} style={styles.image} resizeMode="contain" />
      ) : (
        <Text style={styles.body}>No try-on result yet.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  image: { width: '100%', height: '100%' },
  body: { fontSize: 15, opacity: 0.7 },
});
