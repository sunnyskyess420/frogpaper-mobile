// Gallery backup file IO - the web side.
//
// Export builds the same JSON document as native and hands it to the browser
// as a normal download (it lands in Downloads / Files like any file). Import
// opens a file picker for the .json and returns the parsed doc for
// restoreBackupImages().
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

function downloadJson(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some browsers - give it a beat.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Returns { ok, count, failed, message? }.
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
    downloadJson(backupFileName(), JSON.stringify(doc));
    return {
      ok: true,
      count: images.length,
      failed,
      message:
        `Backed up ${images.length} image${images.length === 1 ? '' : 's'} to a download` +
        (failed ? ` (${failed} could not be read).` : '.'),
    };
  } catch (err) {
    return { ok: false, message: (err && err.message) || 'Backup failed.' };
  }
}

function pickFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json,text/plain';
    input.onchange = () => {
      const file = input.files && input.files[0];
      resolve(file || null);
    };
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

// Returns { ok, cancelled?, doc?, error?, message? }.
export async function pickGalleryBackup() {
  const file = await pickFile();
  if (!file) {
    return { ok: false, cancelled: true };
  }
  let text;
  try {
    text = await file.text();
  } catch (err) {
    return { ok: false, error: 'That file could not be opened.' };
  }
  const parsed = parseBackupDoc(text);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  return { ok: true, doc: parsed, fileName: file.name || null };
}

export default { exportGalleryBackup, pickGalleryBackup };
