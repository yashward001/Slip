import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import type { CartItem } from '@slip/shared';
import { api } from '../lib/api';

/**
 * Universal cart.
 *
 * The same cart the extension writes to — items saved while browsing Zara on a
 * laptop show up here. Currently reads the backend's mock response.
 *
 * TODO(mobile): auth, pull-to-refresh, per-item try-on thumbnail, deep link
 * back out to `product.productUrl` for checkout.
 */
export default function Cart() {
  const [items, setItems] = useState<CartItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listCart()
      .then((res) => setItems(res.items))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={items}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={<Text style={styles.body}>Nothing saved yet.</Text>}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Text style={styles.title}>{item.product.title}</Text>
          <Text style={styles.body}>
            {item.product.retailer} · size {item.selectedSize}
            {item.fitEstimate && ` · ${item.fitEstimate.verdict}`}
          </Text>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 24, gap: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  row: { gap: 4 },
  title: { fontSize: 16, fontWeight: '600' },
  body: { fontSize: 14, opacity: 0.7 },
  error: { fontSize: 14, color: '#c0392b' },
});
