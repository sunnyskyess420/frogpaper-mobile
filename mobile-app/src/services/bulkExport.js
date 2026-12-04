// Bulk export of selected gallery images - the phone port of the desktop's
// "Export Portraits" / bulk export.
//
// The owner picks a mode first (original or a centred 9:16 crop), then a
// destination: on Android the system folder picker (SAF) writes the files
// straight to the card; everywhere else they land in the photo library (or
// downloads on web). Picking the folder happens BEFORE any file is written,
// so a cancelled picker leaves nothing half-exported behind.
//
// Each image is processed one at a time - a failure on one file is counted
// and reported, it never strands the rest.
import { Image, Platform } from 'react-native';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { downloadToCache, ensureMediaPermission, saveToDevice } from './nativeSave';
import { folderNameFromUri } from './saveTarget';
import { getDimensions } from './galleryDimensions';
import { PORTRAIT_RATIO, portraitCrop } from './galleryFilters';

export { PORTRAIT_RATIO, portraitCrop };
export const EXPORT_MODES = ['original', 'portrait'];
export const MODE_LABELS = {
  original: 'Original size',
  portrait: '9:16 crop (centre)',
};

const MIME_BY_EXTENSION = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function mimeFor(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  if (dot < 0) {
    return 'image/jpeg';
  }
  return MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] || 'image/jpeg';
}

// SAF createFileAsync wants the display name without the extension - the
// provider appends it from the MIME type.
function safBaseName(filename) {
  const name = String(filename || 'wallpaper');
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return base || 'wallpaper';
}

function getSize(uri) {
  return new Promise((resolve) => {
    try {
      Image.getSize(
        uri,
        (width, height) => resolve({ width, height }),
        () => resolve(null)
      );
    } catch (err) {
      resolve(null);
    }
  });
}

// Produce the file to export for one image: either the untouched original or
// a centre-cropped JPEG. Returns { base64, mime, fileUri, cleanups } where
// cleanups lists temp files the caller should delete afterwards.
async function renderForExport(item, mode) {
  const cached = await downloadToCache(item.uri);
  const cleanups = [cached.uri];
  try {
    if (mode !== 'portrait') {
      const base64 = await cached.base64();
      return { base64, mime: mimeFor(item.filename), fileUri: cached.uri, cleanups };
    }
    let dims = getDimensions(item.filename);
    if (!dims) {
      dims = await getSize(cached.uri);
    }
    const crop = dims ? portraitCrop(dims.width, dims.height) : null;
    if (!crop) {
      // No usable dimensions - export the original rather than drop the file.
      const base64 = await cached.base64();
      return { base64, mime: mimeFor(item.filename), fileUri: cached.uri, cleanups };
    }
    const result = await manipulateAsync(
      cached.uri,
      [{ crop: { originX: crop.originX, originY: crop.originY, width: crop.width, height: crop.height } }],
      { format: SaveFormat.JPEG, compress: 0.92, base64: true }
    );
    if (!result || !result.base64 || !result.uri) {
      throw new Error('Could not render the crop.');
    }
    cleanups.push(result.uri);
    return {
      base64: result.base64,
      mime: 'image/jpeg',
      fileUri: result.uri,
      cleanups,
    };
  } catch (err) {
    cleanups.forEach((uri) => {
      try {
        new File(uri).delete();
      } catch (cleanupError) {
        // best-effort
      }
    });
    throw err;
  }
}

async function writeSaf(folderUri, filename, base64, mime) {
  const createdUri = await FileSystem.StorageAccessFramework.createFileAsync(
    folderUri,
    safBaseName(filename),
    mime
  );
  await FileSystem.StorageAccessFramework.writeAsStringAsync(createdUri, base64, {
    encoding: 'base64',
  });
}

// Android's folder picker for a one-off export destination. Unlike
// saveTarget.chooseSaveFolder this does NOT change where regular saves go -
// it only grants write access for this export run.
export async function pickExportFolder() {
  if (Platform.OS !== 'android') {
    return { cancelled: true, message: 'Folder export is only available on Android.' };
  }
  const result = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!result || !result.granted || !result.directoryUri) {
    return { cancelled: true };
  }
  return {
    cancelled: false,
    uri: result.directoryUri,
    name: folderNameFromUri(result.directoryUri),
  };
}

// items: [{ filename, uri }] - uri must be a file:// path or a URL the device
// can fetch (the screen passes sourceUri(item), same as Save/Set wallpaper).
// destination: { kind: 'saf', uri, name } | { kind: 'gallery' }
// Returns { exported, failed: [{ filename, message }] }.
export async function exportImages(items, { mode = 'original', destination } = {}) {
  const exported = [];
  const failed = [];
  const list = Array.isArray(items) ? items : [];

  const isGallery = !destination || destination.kind === 'gallery';
  if (isGallery && Platform.OS !== 'web') {
    await ensureMediaPermission();
  }

  for (const item of list) {
    const cleanups = [];
    try {
      const rendered = await renderForExport(item, mode);
      cleanups.push(...rendered.cleanups);
      if (destination && destination.kind === 'saf') {
        await writeSaf(destination.uri, item.filename, rendered.base64, rendered.mime);
      } else if (Platform.OS === 'web') {
        // No media-library save on web - the platform downloader takes it.
        await saveToDevice(rendered.fileUri);
      } else {
        await MediaLibrary.saveToLibraryAsync(rendered.fileUri);
      }
      exported.push(item.filename);
    } catch (err) {
      failed.push({
        filename: item.filename,
        message: (err && err.message) || 'Export failed.',
      });
    } finally {
      cleanups.forEach((uri) => {
        try {
          new File(uri).delete();
        } catch (cleanupError) {
          // best-effort cache cleanup - never blocks the result
        }
      });
    }
  }
  return { exported, failed };
}
