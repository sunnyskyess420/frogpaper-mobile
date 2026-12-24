// The browser's own wallpaper gallery - the web twin of localGallery.js.
//
// There is no document directory on the web, so the "phone gallery" lives in
// IndexedDB instead: one record per image (the bytes as a Blob plus the same
// JSON metadata the native sidecar carries). It persists across reloads and is
// private to this browser - clearing site data removes it, same as uninstalling
// the app removes the phone copy.
//
// `uri` values are blob: object URLs minted from the stored Blob. They are
// cached per session and revoked when the image is replaced or deleted.
// Everything is best-effort: an unavailable IndexedDB degrades to "no
// gallery", never to an exception.
export const SOURCE_PHONE = 'phone';
export const SOURCE_IMPORTED = 'imported';

const DB_NAME = 'frogpaper-gallery';
const DB_VERSION = 1;
const STORE = 'images';

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
};

let dbPromise = null;
const urlCache = new Map(); // store name -> object URL

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'name' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch (err) {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function tx(db, mode, run) {
  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      let value;
      if (request && typeof request.onsuccess !== 'undefined') {
        request.onsuccess = () => {
          value = request.result;
        };
        request.onerror = () => reject(request.error);
      }
      // The transaction completing is the durability point - resolving on
      // request.onsuccess alone can race the commit.
      transaction.oncomplete = () => resolve(value);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    } catch (err) {
      reject(err);
    }
  });
}

function getAll(db) {
  return tx(db, 'readonly', (store) => store.getAll());
}

function getOne(db, name) {
  return tx(db, 'readonly', (store) => store.get(name));
}

function put(db, record) {
  return tx(db, 'readwrite', (store) => store.put(record));
}

function del(db, name) {
  return tx(db, 'readwrite', (store) => store.delete(name));
}

// Same rule as the native store: a filename may contain a separator, and the
// store is flat, so separators fold into "__".
function storeName(filename) {
  return String(filename || '').replace(/[\\/]+/g, '__');
}

function mimeFor(name, blob) {
  if (blob && blob.type) {
    return blob.type;
  }
  const dot = String(name).lastIndexOf('.');
  const ext = dot >= 0 ? String(name).slice(dot + 1).toLowerCase() : '';
  return MIME_BY_EXT[ext] || 'image/jpeg';
}

function base64ToBytes(data) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uriFor(name, blob) {
  if (!urlCache.has(name)) {
    urlCache.set(name, URL.createObjectURL(blob));
  }
  return urlCache.get(name);
}

function revokeUri(name) {
  const url = urlCache.get(name);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(name);
  }
}

function describe(record) {
  const meta = record.meta && typeof record.meta === 'object' ? record.meta : null;
  const descriptor = {
    filename: record.name,
    uri: uriFor(record.name, record.blob),
    size: record.blob ? record.blob.size : record.size || 0,
    mtime: record.updatedAt || record.createdAt || 0,
    source: meta && meta.source === SOURCE_IMPORTED ? SOURCE_IMPORTED : SOURCE_PHONE,
  };
  if (meta && Number.isFinite(meta.width)) {
    descriptor.width = meta.width;
  }
  if (meta && Number.isFinite(meta.height)) {
    descriptor.height = meta.height;
  }
  if (meta && typeof meta.prompt === 'string') {
    descriptor.prompt = meta.prompt;
  }
  if (meta && typeof meta.negativePrompt === 'string') {
    descriptor.negativePrompt = meta.negativePrompt;
  }
  if (meta && typeof meta.provider === 'string') {
    descriptor.provider = meta.provider;
  }
  return descriptor;
}

export function ensureLocalDir() {
  // IndexedDB needs no directory - the store itself is the "dir". Returns a
  // truthy marker so callers that probe availability keep working.
  return openDb().then((db) => (db ? { web: true } : null));
}

export async function listLocalImages() {
  const db = await openDb();
  if (!db) {
    return [];
  }
  try {
    const records = await getAll(db);
    return records
      .filter((record) => record && record.blob)
      .map(describe)
      .sort((a, b) => b.mtime - a.mtime);
  } catch (err) {
    return [];
  }
}

export async function localImageCount() {
  const db = await openDb();
  if (!db) {
    return 0;
  }
  try {
    const records = await getAll(db);
    return records.filter((record) => record && record.blob).length;
  } catch (err) {
    return 0;
  }
}

export async function getLocalGalleryStats() {
  const db = await openDb();
  if (!db) {
    return { count: 0, bytes: 0 };
  }
  try {
    const records = await getAll(db);
    let bytes = 0;
    let count = 0;
    for (const record of records) {
      if (record && record.blob) {
        count += 1;
        bytes += record.blob.size || 0;
      }
    }
    return { count, bytes };
  } catch (err) {
    return { count: 0, bytes: 0 };
  }
}

export async function getLocalImage(filename) {
  const db = await openDb();
  const name = storeName(filename);
  if (!db || !name) {
    return null;
  }
  try {
    const record = await getOne(db, name);
    if (!record || !record.blob) {
      return null;
    }
    return { ...describe(record), meta: record.meta || null };
  } catch (err) {
    return null;
  }
}

// Raw bytes + metadata for one image, for the gallery backup file. `data` is
// base64 so it survives JSON.stringify into a single downloadable file.
export async function readLocalImageData(filename) {
  const db = await openDb();
  const name = storeName(filename);
  if (!db || !name) {
    return { ok: false, message: 'This browser cannot read the gallery.' };
  }
  try {
    const record = await getOne(db, name);
    if (!record || !record.blob) {
      return { ok: false, message: 'That image is not in this browser gallery.' };
    }
    const buffer = await record.blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return {
      ok: true,
      filename: record.name,
      data: btoa(binary),
      meta: record.meta || null,
      size: record.blob.size,
    };
  } catch (err) {
    return { ok: false, message: (err && err.message) || 'Could not read that image.' };
  }
}

async function blobFromInput({ bytes, remoteUrl, localUri }, name) {
  if (bytes !== undefined && bytes !== null) {
    if (typeof bytes === 'string') {
      return new Blob([base64ToBytes(bytes)], { type: mimeFor(name) });
    }
    return new Blob([bytes], { type: mimeFor(name) });
  }
  const url = remoteUrl || localUri;
  if (!url) {
    return null;
  }
  // fetch() handles https:, blob: and data: URLs alike - remote downloads,
  // picked files and canvas output all arrive as one of those.
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Download failed (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  return blob.type ? blob : new Blob([blob], { type: mimeFor(name, blob) });
}

export async function saveLocalImage({ bytes, remoteUrl, localUri, filename, meta } = {}) {
  const db = await openDb();
  if (!db) {
    return { ok: false, message: 'This browser cannot keep a local gallery.' };
  }
  const name = storeName(filename);
  if (!name) {
    return { ok: false, message: 'The image has no filename.' };
  }
  try {
    const blob = await blobFromInput({ bytes, remoteUrl, localUri }, name);
    if (!blob) {
      return { ok: false, message: 'There is nothing to save.' };
    }
    const existing = await getOne(db, name).catch(() => null);
    const now = Date.now();
    await put(db, {
      name,
      blob,
      meta: meta && typeof meta === 'object' ? meta : null,
      size: blob.size,
      createdAt: (existing && existing.createdAt) || now,
      updatedAt: now,
    });
    revokeUri(name); // the stored bytes changed - mint a fresh object URL
    return { ok: true, filename: name, uri: uriFor(name, blob), size: blob.size };
  } catch (err) {
    return {
      ok: false,
      message: (err && err.message) || 'Could not save the image in this browser.',
    };
  }
}

export async function deleteLocalImage(filename) {
  const db = await openDb();
  const name = storeName(filename);
  if (!db || !name) {
    return { ok: true, removed: 0 };
  }
  try {
    const existing = await getOne(db, name);
    if (existing) {
      await del(db, name);
      revokeUri(name);
      return { ok: true, removed: 1 };
    }
    return { ok: true, removed: 0 };
  } catch (err) {
    return { ok: true, removed: 0 };
  }
}

// SAF folder import is an Android-only feature - browsers cannot enumerate a
// user-picked directory without a (rarely supported) File System Access API,
// and the upload flow already covers adding pictures on web.
export async function importFromFolder() {
  return {
    ok: false,
    imported: 0,
    skipped: 0,
    failed: 0,
    reason: 'unsupported',
    message: 'Folder import is only available in the Android app.',
  };
}

export function describeImport(result) {
  if (!result) {
    return 'Import did not run.';
  }
  if (result.message) {
    return result.message;
  }
  if (result.ok) {
    return `Imported ${result.imported} image${result.imported === 1 ? '' : 's'}.`;
  }
  return 'Could not import from the folder.';
}

export default {
  SOURCE_PHONE,
  SOURCE_IMPORTED,
  ensureLocalDir,
  listLocalImages,
  localImageCount,
  getLocalGalleryStats,
  getLocalImage,
  readLocalImageData,
  saveLocalImage,
  deleteLocalImage,
  importFromFolder,
  describeImport,
};
