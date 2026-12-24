// Gallery backup file IO - the native (Android/iOS) side.
//
// Export gathers every local-gallery image as base64, wraps them in the shared
// backup document, writes one JSON file to the cache and hands it to the
// system share sheet - the owner picks Drive, Files, email, whatever. Import
// is the reverse: pick the .json, parse it, hand the doc back so the caller
// can restoreBackupImages() it.
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { listLocalImages, readLocalImageData } from './localGallery';
import {
  backupFileName,
  buildBackupDoc,
  parseBackupDoc,
} from './backupFormat';

async function collectImages() {
  const list = await listLocalImages();
  const images = [];
  let failed = 0;
  for (const item of list) {
    const data = await readLocalImageData(item.filename);
    if (data && data.ok) {
      images.push(data);
    } else {
      failed += 1;
    }
  }
  return { images, failed, total: list.length };
}

// Returns { ok, count, failed, cancelled?, message? }.
export async function exportGalleryBackup() {
  try {
    const { images, failed, total } = await collectImages();
    if (total === 0) {
      return { ok: false, message: 'The gallery is empty - nothing to back up.' };
    }
    if (images.length === 0) {
      return { ok: false, message: 'None of the gallery images could be read.' };
    }
    const doc = buildBackupDoc(images);
    const name = backupFileName();
    const uri = `${FileSystem.cacheDirectory}${name}`;
    await FileSystem.writeAsStringAsync(uri, JSON.stringify(doc));
    if (!(await Sharing.isAvailableAsync())) {
      return { ok: false, message: 'Sharing is not available on this device.' };
    }
    await Sharing.shareAsync(uri, {
      mimeType: 'application/json',
      dialogTitle: 'Back up FrogPaper gallery',
    });
    return {
      ok: true,
      count: images.length,
      failed,
      message:
        `Backed up ${images.length} image${images.length === 1 ? '' : 's'}` +
        (failed ? ` (${failed} could not be read).` : '.'),
    };
  } catch (err) {
    return { ok: false, message: (err && err.message) || 'Backup failed.' };
  }
}

// Returns { ok, cancelled?, doc?, error?, message? } - doc feeds
// restoreBackupImages() in backupFormat.js.
export async function pickGalleryBackup() {
  let picked;
  try {
    picked = await DocumentPicker.getDocumentAsync({
      type: ['application/json', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
    });
  } catch (err) {
    return { ok: false, cancelled: true };
  }
  const asset = picked && !picked.canceled ? picked.assets && picked.assets[0] : null;
  if (!asset || !asset.uri) {
    return { ok: false, cancelled: true };
  }
  let text;
  try {
    text = await FileSystem.readAsStringAsync(asset.uri);
  } catch (err) {
    return { ok: false, error: 'That file could not be opened.' };
  }
  const parsed = parseBackupDoc(text);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  return { ok: true, doc: parsed, fileName: asset.name || null };
}

export default { exportGalleryBackup, pickGalleryBackup };
