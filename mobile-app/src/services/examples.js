// Bundled sample wallpapers, shown on Home while the gallery is empty so a
// first-time visitor can poke around without generating anything (or waiting
// on the backend). Tapping one saves it into the local gallery like any
// other wallpaper. Images are small (~50-120 KB each) so the bundle stays light.
import { Asset } from 'expo-asset';

export const EXAMPLES = [
  { id: 'sample-1', asset: require('../../assets/examples/sample-1.jpg') },
  { id: 'sample-2', asset: require('../../assets/examples/sample-2.jpg') },
  { id: 'sample-3', asset: require('../../assets/examples/sample-3.jpg') },
  { id: 'sample-4', asset: require('../../assets/examples/sample-4.jpg') },
];

// Resolves a bundled asset to a file/URL the gallery store can read.
// On web this is the bundled asset URL; on native a local file URI.
export async function exampleUri(example) {
  const asset = Asset.fromModule(example.asset);
  if (!asset.localUri && typeof asset.downloadAsync === 'function') {
    await asset.downloadAsync().catch(() => {});
  }
  return asset.localUri || asset.uri || null;
}
