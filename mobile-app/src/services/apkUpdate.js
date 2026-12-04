// In-app APK update install (M-19).
//
// The update check already knows the GitHub release; this module turns that
// into an installed app without sending the user to a browser:
//   1. download the release's .apk asset into the cache directory
//   2. verify it is really an APK (PK zip magic) and the byte count matches
//      what GitHub says the asset is - a partial or an HTML error page is
//      deleted, never installed
//   3. hand it to Android's package installer through a content:// URI from
//      expo-file-system's FileSystemFileProvider, with read permission granted
//
// Android-only: every other platform reports { supported: false } and the
// caller falls back to opening the release page.
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';

const APK_MIME = 'application/vnd.android.package-archive';
// Intent.FLAG_GRANT_READ_URI_PERMISSION - the installer may read our cache file.
const FLAG_GRANT_READ_URI_PERMISSION = 1;
const APK_FILE_NAME = 'frogpaper-update.apk';
// First four bytes of every APK: 'PK\x03\x04' (it is a zip archive).
const APK_MAGIC_B64_PREFIX = 'UEsD';

export function apkInstallSupported() {
  return Platform.OS === 'android';
}

function apkCacheFile() {
  return new File(Paths.cache, APK_FILE_NAME);
}

function deleteQuietly(file) {
  try {
    if (file && file.exists) {
      file.delete();
    }
  } catch (err) {
    // best-effort - a leftover cache file is harmless
  }
}

// Downloads the APK asset into the cache. Resolves to the local File, or
// throws with a user-readable message. A failed/partial download is deleted.
export async function downloadApk({ url, expectedSize = null, timeoutMs = 300000 } = {}) {
  if (!url) {
    throw new Error('This release has no APK to download.');
  }
  const dest = apkCacheFile();
  deleteQuietly(dest);
  let downloaded = null;
  try {
    downloaded = await File.downloadFileAsync(url, dest, { idempotent: true });
  } catch (err) {
    deleteQuietly(downloaded || dest);
    throw new Error(
      (err && err.message) || 'The download failed. Check your connection and try again.'
    );
  }
  const file = downloaded || dest;
  try {
    if (!file.exists) {
      throw new Error('The download produced no file.');
    }
    // Size check against the release asset when GitHub told us one - catches
    // truncated downloads that still "completed".
    if (Number.isFinite(expectedSize) && expectedSize > 0 && file.size !== expectedSize) {
      throw new Error(
        `The download looks incomplete (${file.size} of ${expectedSize} bytes).`
      );
    }
    // Magic bytes: an APK is a zip. Reads only the head of the file.
    const head = await FileSystem.readAsStringAsync(file.uri, {
      encoding: 'base64',
      position: 0,
      length: 4,
    });
    if (!head || !head.startsWith(APK_MAGIC_B64_PREFIX)) {
      throw new Error('The download is not an APK file.');
    }
    return file;
  } catch (err) {
    deleteQuietly(file);
    throw err;
  }
}

// Fires Android's package-installer activity for a downloaded APK.
// Resolves when the user comes back from the installer; rejects only when the
// intent itself cannot be launched.
export async function installApk(file) {
  const fileUri = typeof file === 'string' ? file : file && file.uri;
  if (!fileUri) {
    throw new Error('No APK file to install.');
  }
  const contentUri = await FileSystem.getContentUriAsync(fileUri);
  const result = await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: APK_MIME,
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  });
  return result;
}

// Full flow: download -> verify -> install. Returns a result object instead
// of throwing so screens can phrase it:
//   { ok: true, installed: 'prompted' }   - installer is on screen now
//   { ok: false, message, fallback: true } - caller should open the release page
export async function installUpdate(record = {}, { onPhase } = {}) {
  if (!apkInstallSupported()) {
    return { ok: false, fallback: true, message: 'In-app install is Android-only.' };
  }
  const apkUrl = record.apkUrl || null;
  if (!apkUrl) {
    return {
      ok: false,
      fallback: true,
      message: 'This release has no APK attached - opening the download page instead.',
    };
  }
  try {
    if (onPhase) {
      onPhase('download');
    }
    const file = await downloadApk({ url: apkUrl, expectedSize: record.apkSize });
    try {
      if (onPhase) {
        onPhase('install');
      }
      await installApk(file);
      return { ok: true, installed: 'prompted' };
    } finally {
      // The installer reads through the content URI grant; once the intent
      // has been handed off the cache copy is ours to drop.
      deleteQuietly(file);
    }
  } catch (err) {
    return {
      ok: false,
      fallback: false,
      message: (err && err.message) || 'Could not install the update.',
    };
  }
}

export default {
  apkInstallSupported,
  downloadApk,
  installApk,
  installUpdate,
};
