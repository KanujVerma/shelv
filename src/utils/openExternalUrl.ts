import { Linking } from 'react-native';
import * as Haptics from 'expo-haptics';

/** Opens an external URL when present, ignoring launcher failures. */
export function openExternalUrl(url?: string): void {
  if (!url) return;
  void Haptics.selectionAsync();
  void Linking.openURL(url).catch(() => {});
}
