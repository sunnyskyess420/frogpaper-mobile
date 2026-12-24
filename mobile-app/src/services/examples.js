// Bundled sample wallpapers, shown on Home while the gallery is empty so a
// first-time visitor can poke around without generating anything (or waiting
// on the backend). Tapping one saves it into the local gallery like any
// other wallpaper. Images are small (~50-120 KB each) so the bundle stays light.
import { Asset } from 'expo-asset';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { listLocalImages, saveLocalImage } from './localGallery';
import { PHONE as PHONE_SOURCE } from './gallerySource';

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

// One-time seed: the four bundled samples are written into the local gallery
// on first launch so a new user lands on a populated gallery. The flag keeps
// it single-shot - wallpapers the user later deletes stay deleted.
const SEED_KEY = '@frogpaper/examples_seeded';

export async function seedExamples() {
  try {
    if (await AsyncStorage.getItem(SEED_KEY)) {
      return { seeded: false };
    }
    const images = await listLocalImages().catch(() => []);
    const have = new Set(images.map((img) => img && img.filename));
    let added = 0;
    for (const example of EXAMPLES) {
      const name = `${example.id}.jpg`;
      if (have.has(name)) {
        continue;
      }
      const uri = await exampleUri(example);
      if (!uri) {
        continue;
      }
      const saved = await saveLocalImage({
        localUri: uri,
        filename: name,
        meta: { source: PHONE_SOURCE, prompt: 'FrogPaper example wallpaper' },
      });
      if (saved && saved.ok) {
        added += 1;
      }
    }
    await AsyncStorage.setItem(SEED_KEY, '1');
    return { seeded: true, added };
  } catch (err) {
    return { seeded: false };
  }
}
