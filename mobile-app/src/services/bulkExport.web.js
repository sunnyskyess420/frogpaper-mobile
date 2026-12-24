// Bulk export for the web build.
//
// The native version writes through SAF / the media library; a browser can do
// neither, so each image becomes a normal download instead. "Original" passes
// the bytes through untouched; "9:16 crop" is done with a canvas - centre
// crop, JPEG out, same rule as the native portraitCrop().
//
// Browsers may ask permission before allowing several automatic downloads -
// that prompt is the user's, not ours to suppress.
import { portraitCrop } from './galleryFilters';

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

function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename || 'frogpaper-wallpaper.jpg';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start each download before releasing.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 8000);
}

function portraitName(filename) {
  const name = String(filename || 'wallpaper');
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem || 'wallpaper'}-portrait.jpg`;
}

// Canvas centre-crop to the desktop's 9:16 rule. Returns a JPEG Blob.
async function cropToPortrait(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const crop = portraitCrop(bitmap.width, bitmap.height);
    if (!crop) {
      throw new Error('Could not measure the image for cropping.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const context = canvas.getContext('2d');
    context.drawImage(
      bitmap,
      crop.originX,
      crop.originY,
      crop.width,
      crop.height,
      0,
      0,
      crop.width,
      crop.height
    );
    const out = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('Crop produced no image.'))),
        'image/jpeg',
        0.92
      );
    });
    return out;
  } finally {
    bitmap.close();
  }
}

// Kept for signature parity with the native module - the screen only calls it
// on Android, but a stray call should report rather than crash.
export async function pickExportFolder() {
  return { cancelled: true, message: 'Folder export is only available on Android.' };
}

// items: [{ filename, uri }] - uri may be https:, blob: or data:; fetch()
// handles all three, which covers server images and IndexedDB gallery blobs.
export async function exportImages(items, { mode = 'original' } = {}) {
  const exported = [];
  const failed = [];
  const list = Array.isArray(items) ? items : [];

  for (const item of list) {
    try {
      const response = await fetch(item.uri);
      if (!response.ok) {
        throw new Error(`Download failed (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      if (mode === 'portrait') {
        const cropped = await cropToPortrait(blob);
        downloadBlob(cropped, portraitName(item.filename));
      } else {
        const typed =
          blob.type && blob.type.startsWith('image/')
            ? blob
            : new Blob([blob], { type: mimeFor(item.filename) });
        downloadBlob(typed, item.filename);
      }
      exported.push(item.filename);
    } catch (err) {
      failed.push({
        filename: item.filename,
        message: (err && err.message) || 'Export failed.',
      });
    }
  }
  return { exported, failed };
}
