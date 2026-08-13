import { useState } from 'react';
import { Link } from 'expo-router';
import { StyleSheet, Text, TextInput, View } from 'react-native';

/**
 * Onboarding.
 *
 * Collects the height anchor. This single number is what converts scale-free
 * pose landmarks into centimetres, so nothing downstream works without it —
 * see `deriveMeasurements` in @slip/shared.
 *
 * TODO(mobile): persist to Supabase `profiles.height_cm` and validate the range.
 */
export default function Onboarding() {
  const [heightCm, setHeightCm] = useState('');

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Let&apos;s get your measurements</Text>
      <Text style={styles.body}>
        Slip needs one real measurement to scale everything else. Your height is the anchor.
      </Text>

      <TextInput
        style={styles.input}
        value={heightCm}
        onChangeText={setHeightCm}
        placeholder="Height in cm"
        keyboardType="number-pad"
        accessibilityLabel="Your height in centimetres"
      />

      <Link href="/scan" style={styles.link}>
        Continue to body scan
      </Link>
      <Link href="/cart" style={styles.link}>
        View universal cart
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 16 },
  heading: { fontSize: 22, fontWeight: '600' },
  body: { fontSize: 15, opacity: 0.7, lineHeight: 22 },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
  link: { fontSize: 16, paddingVertical: 8 },
});
