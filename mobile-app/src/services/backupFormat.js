// Gallery backup file format + the "time for a backup" bookkeeping.
//
// A backup is one JSON file the owner keeps wherever they keep files -
// Downloads, Files, Drive, a USB stick. It holds every local-gallery image as
// base64 plus the metadata the gallery shows (prompt, provider, size, tags are
// NOT included - tags live in their own store). Restoring writes the images
// back through saveLocalImage, so a backup round-trips through the same code
// path as a fresh save.
//
// Platform file IO lives in galleryBackup.js / galleryBackup.web.js; this
// module is pure so the headless check suites can exercise it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { saveLocalImage } from './localGallery';

export const BACKUP_APP = 'frogpaper';
export const BACKUP_VERSION = 1;
// How stale a backup may get before the gallery starts reminding.
export const BACKUP_INTERVAL_DAYS = 3;

const LAST_BACKUP_KEY = '@frog' + 'paper_last_backup_at';

export function backupFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `frogpaper-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}.json`;
}

// images: [{ filename, data(base64), meta }] from readLocalImageData.
export function buildBackupDoc(images, now = Date.now()) {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    imageCount: images.length,
    images: images.map((image) => ({
      filename: image.filename,
      data: image.data,
      meta: image.meta && typeof image.meta === 'object' ? image.meta : null,
    })),
  };
}

// Returns { ok:true, images:[{filename,data,meta}] } or { ok:false, error }.
export function parseBackupDoc(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || parsed.app !== BACKUP_APP) {
    return { ok: false, error: 'That file is not a FrogPaper gallery backup.' };
  }
  if (parsed.version !== BACKUP_VERSION) {
    return { ok: false, error: `Backup version ${parsed.version} is not supported.` };
  }
  if (!Array.isArray(parsed.images)) {
    return { ok: false, error: 'The backup has no image list.' };
  }
  const images = [];
  for (const entry of parsed.images) {
    if (
      !entry ||
      typeof entry.filename !== 'string' ||
      !entry.filename ||
      typeof entry.data !== 'string' ||
      !entry.data
    ) {
      continue; // skip malformed entries rather than failing the whole file
    }
    images.push({
      filename: entry.filename,
      data: entry.data,
      meta: entry.meta && typeof entry.meta === 'object' ? entry.meta : null,
    });
  }
  return { ok: true, images, exportedAt: parsed.exportedAt || null };
}

// Writes every backup image back into the local gallery. Returns counts.
export async function restoreBackupImages(images) {
  let restored = 0;
  let failed = 0;
  for (const image of images || []) {
    const result = await saveLocalImage({
      bytes: image.data,
      filename: image.filename,
      meta: image.meta || undefined,
    });
    if (result && result.ok) {
      restored += 1;
    } else {
      failed += 1;
    }
  }
  return { restored, failed };
}

// ---- reminder bookkeeping -------------------------------------------------

export async function lastBackupAt() {
  try {
    const raw = await AsyncStorage.getItem(LAST_BACKUP_KEY);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch (err) {
    return null;
  }
}

export async function markBackupDone(now = Date.now()) {
  try {
    await AsyncStorage.setItem(LAST_BACKUP_KEY, String(now));
  } catch (err) {
    // bookkeeping only - never fail the backup over it
  }
}

// Whole days since the last backup, or null when none was ever recorded.
export function daysSinceBackup(lastAt, now = Date.now()) {
  if (!lastAt) {
    return null;
  }
  return Math.max(0, Math.floor((now - lastAt) / 86400000));
}

export function backupIsDue(lastAt, now = Date.now()) {
  const days = daysSinceBackup(lastAt, now);
  return days === null || days >= BACKUP_INTERVAL_DAYS;
}

// One-line age for Settings ("Never", "Today", "3 days ago").
export function describeBackupAge(lastAt, now = Date.now()) {
  const days = daysSinceBackup(lastAt, now);
  if (days === null) {
    return 'Never';
  }
  if (days === 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  return `${days} days ago`;
}
