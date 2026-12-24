// API service layer - talks to the Flask backend.
//
// Backend URL resolution is automatic per platform:
//   - web            -> http://localhost:5000
//   - Android device -> tries the Expo Go dev-host LAN IP (auto-detected),
//                       then emulator alias 10.0.2.2, then localhost
//   - iOS device     -> tries the Expo Go dev-host LAN IP (auto-detected)
//
// The auto-detected IP comes from Expo Go itself: when the phone loads the app
// from the dev server it already knows the PC's LAN address (expoConfig.hostUri,
// e.g. "192.168.1.20:8081"). The backend lives on the same PC, just on port 5000.
//
// No address is hardcoded anywhere: a shipped build talks to the cloud backend
// (or a server the owner typed in), and only a development build can discover the
// PC it was loaded from.

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { recordError } from './errorLog';
import { getDeviceId, deviceIdIfLoaded } from './deviceId';

export const EMULATOR_ALIAS = '10.0.2.2'; // Android emulator alias for the host machine
// The backend every install talks to unless the owner saves their own address.
// Without this a shipped build has nothing that can reach a server at all.
export const CLOUD_SERVER_URL = 'https://frogpaper-mobile.onrender.com';
const PORT = 5000;
const CUSTOM_SERVER_KEY = '@frogpaper_custom_server_url';
const ACCESS_KEY_KEY = '@frogpaper_access_key';

// BYOK keys - stored only on this device, sent with each generate request.
// The backend uses these INSTEAD of any server-side keys when present, and
// never logs or persists them. Cleared by tapping "Clear" in Settings.
const GEMINI_KEY_STORE = '@frogpaper_user_gemini_key';
const HF_TOKEN_STORE = '@frogpaper_user_hf_token';
const REPLICATE_TOKEN_STORE = '@frogpaper_user_replicate_token';

// Derives http://<PC-LAN-IP>:5000 from the Expo Go dev server host, or null
// when not running inside Expo Go (web, production build).
function devHostLanUrl() {
  try {
    const hostUri = Constants.expoConfig && Constants.expoConfig.hostUri;
    if (typeof hostUri === 'string' && hostUri.includes(':')) {
      const host = hostUri.split(':')[0];
      // only trust dotted LAN hosts (e.g. "192.168.1.20"), never localhost
      if (host && host.includes('.') && host !== '127.0.0.1' && !host.endsWith('.exp.direct')) {
        return `http://${host}:${PORT}`;
      }
    }
  } catch (error) {
    // Constants unavailable - fall through to static candidates
  }
  return null;
}

let customServerUrl = null;
// Ships with the app so a fresh install needs no setup: generating simply
// works. Honest note: because it travels inside the app, it can be read out of
// it. It keeps random scanners off the server; it is not real security.
export const BUILT_IN_ACCESS_KEY = 'frogpaper-dev-secret-2026';

let accessKey = null;
// Cached so the synchronous imageUrl() can include it.
let deviceId = null;

// BYOK keys - cached in memory after first load. Updated by setX() functions.
let userGeminiKey = null;
let userHfToken = null;
let userReplicateToken = null;

export async function setAccessKey(key) {
  if (!key || key.trim() === '') {
    // Clearing means "go back to the shipped key", not "have no key at all" -
    // an empty key would make every request fail.
    await AsyncStorage.removeItem(ACCESS_KEY_KEY);
    accessKey = BUILT_IN_ACCESS_KEY;
  } else {
    const trimmed = key.trim();
    await AsyncStorage.setItem(ACCESS_KEY_KEY, trimmed);
    accessKey = trimmed;
  }
}

export async function getAccessKey() {
  if (accessKey !== null) {
    return accessKey;
  }
  try {
    accessKey = (await AsyncStorage.getItem(ACCESS_KEY_KEY)) || BUILT_IN_ACCESS_KEY;
    return accessKey;
  } catch (error) {
    return BUILT_IN_ACCESS_KEY;
  }
}

// Load access key on startup. Kept as a named promise so the first request of
// the session can wait for the AsyncStorage read instead of racing it.
const accessKeyPreloadPromise = getAccessKey().catch(() => {});

// Loaded at startup too, and ordered after the key so an id is in place before
// the first image URL is built.
const deviceIdPreloadPromise = accessKeyPreloadPromise
  .then(() => getDeviceId())
  .then((id) => {
    deviceId = id;
    return id;
  })
  .catch(() => {});

// --- BYOK (Bring Your Own Key) helpers -------------------------------------
// These functions store the user's personal API keys on this device only.
// They are sent as headers on every generate request and never appear in
// URLs, body, or logs. They persist across app restarts until cleared.
//
// Storage backend:
//   - Native (Android/iOS): expo-secure-store. Encrypted at rest by the OS
//     keychain / Keystore, never written to plain files.
//   - Web: expo-secure-store is native-only. We fall back to AsyncStorage on
//     web. AsyncStorage on web is sandboxed but not encrypted - it is a
//     development convenience, not a security boundary. The native build
//     never lands a key in AsyncStorage once migration has run.
//
// Migration: a previous release stored these keys in AsyncStorage. On the
// first SecureStore read of a key that is empty, we look for the matching
// legacy AsyncStorage value, copy it into SecureStore, then delete the
// legacy key. The migration is idempotent - once the legacy key is gone
// the migration step becomes a no-op.

// True only when SecureStore is usable on this platform. Computed once on
// module load so we don't re-evaluate Platform.OS on every key read.
const USE_SECURE_STORE = Platform.OS === 'android' || Platform.OS === 'ios';

// SecureStore rejects keys outside [A-Za-z0-9._-]; the '@frogpaper_...'
// names used for AsyncStorage threw on every native write, which is why
// Settings reported "token not saved". Translate only for the secure
// backend - the AsyncStorage name, and any legacy value under it, is
// unchanged, so migration keeps working.
function secureStoreKey(storageKey) {
  return storageKey.replace(/[^a-zA-Z0-9._-]/g, '_');
}

// Reads a BYOK key from the active backend (SecureStore on native,
// AsyncStorage on web). Returns null when absent or unreadable - the
// caller treats null as "no key saved".
async function _readByokKey(storageKey) {
  try {
    if (USE_SECURE_STORE) {
      return await SecureStore.getItemAsync(secureStoreKey(storageKey));
    }
    return await AsyncStorage.getItem(storageKey);
  } catch (error) {
    // An unreadable secret store must never throw upwards - the app
    // should treat this the same as "no key saved" and continue.
    return null;
  }
}

// Writes a BYOK key to the active backend and proves it landed: the value is
// read back and compared before the caller is told the save worked. Returns
// true only when the key is really in storage.
//
// Why the read-back: a Keychain / Keystore write can report success and still
// come back empty on the next launch (an invalidated Keystore entry is the
// usual cause). Before this check Settings said "key saved" while the next
// cold start found nothing - the exact "it does not stick" report.
async function _writeByokKey(storageKey, value) {
  try {
    if (USE_SECURE_STORE) {
      // SecureStore uses keychain accessibility. No options dict needed -
      // the default (secure after first unlock) is correct for an app
      // whose secrets are only needed while it is open.
      await SecureStore.setItemAsync(secureStoreKey(storageKey), value);
    } else {
      await AsyncStorage.setItem(storageKey, value);
    }
  } catch (error) {
    // Report, do not swallow: Settings now says "not saved" instead of
    // claiming a key is stored when the OS refused it.
    recordError(error, `byok write ${storageKey}`);
    return false;
  }

  try {
    const stored = USE_SECURE_STORE
      ? await SecureStore.getItemAsync(secureStoreKey(storageKey))
      : await AsyncStorage.getItem(storageKey);
    if (stored === value) {
      return true;
    }
    recordError(
      new Error(`Secure storage kept a different value for ${storageKey}`),
      'byok verify',
    );
    return false;
  } catch (error) {
    recordError(error, `byok verify ${storageKey}`);
    return false;
  }
}

// Removes a BYOK key from both backends. Used by the "Clear" buttons in
// Settings. Also called by the migration step to wipe the legacy
// AsyncStorage copy after a successful copy into SecureStore.
async function _deleteByokKey(storageKey) {
  try {
    if (USE_SECURE_STORE) {
      await SecureStore.deleteItemAsync(secureStoreKey(storageKey));
    }
  } catch (error) {
    // ignore: SecureStore.deleteItemAsync throws when the key is absent
  }
  try {
    await AsyncStorage.removeItem(storageKey);
  } catch (error) {
    // ignore: storage may already be empty
  }
}

// One-shot migration for a single key: if the secure store does not have
// it but the legacy AsyncStorage slot does, copy it across and then wipe
// the legacy slot. After the first successful run the legacy slot is
// empty, so this is safe to call on every read. No-op on web (SecureStore
// is not in use, so there is nothing to migrate to).
async function _migrateByokKey(storageKey) {
  if (!USE_SECURE_STORE) {
    return;
  }
  let secureValue;
  try {
    secureValue = await SecureStore.getItemAsync(secureStoreKey(storageKey));
  } catch (error) {
    // If we cannot even read SecureStore, do not attempt a migration:
    // writing the legacy value back into AsyncStorage would just leave it
    // where it already is, and writing to SecureStore would also fail.
    return;
  }
  if (secureValue) {
    return; // already migrated (or natively saved)
  }
  let legacyValue;
  try {
    legacyValue = await AsyncStorage.getItem(storageKey);
  } catch (error) {
    return;
  }
  if (!legacyValue) {
    return;
  }
  try {
    await SecureStore.setItemAsync(secureStoreKey(storageKey), legacyValue);
    // Only wipe the legacy slot after the secure write succeeded. A crash
    // here would leave the value in both places, which is safe - the next
    // read picks the SecureStore copy, and the next migration call is a
    // no-op because secureValue is now non-null.
    await AsyncStorage.removeItem(storageKey);
  } catch (error) {
    // Swallow: nothing the caller can do. The legacy value is still in
    // place, so the next launch will try the migration again.
  }
}

async function _loadByokKey(storageKey, getCached, setCached) {
  await _migrateByokKey(storageKey);
  const value = await _readByokKey(storageKey);
  // A save that landed while this read was in flight must win: never replace
  // a key the owner just typed with the older value this read started with.
  if (!getCached()) {
    setCached(value || '');
    return value || '';
  }
  return getCached();
}

// Returns { ok, saved }:
//   ok    - the storage backend accepted the value (or the clear), confirmed
//           by reading it back.
//   saved - a key is now stored (false means it was cleared).
async function _saveByokKey(storageKey, value, setter) {
  if (!value || value.trim() === '') {
    await _deleteByokKey(storageKey);
    setter('');
    return { ok: true, saved: false };
  }
  const trimmed = value.trim();
  const ok = await _writeByokKey(storageKey, trimmed);
  if (ok) {
    setter(trimmed);
  }
  return { ok, saved: ok };
}

export async function setGeminiKey(key) {
  return _saveByokKey(GEMINI_KEY_STORE, key, (v) => { userGeminiKey = v; });
}

export async function getGeminiKey() {
  if (userGeminiKey !== null) return userGeminiKey;
  return _loadByokKey(
    GEMINI_KEY_STORE,
    () => userGeminiKey,
    (v) => { userGeminiKey = v; },
  );
}

export async function setHfToken(token) {
  return _saveByokKey(HF_TOKEN_STORE, token, (v) => { userHfToken = v; });
}

export async function getHfToken() {
  if (userHfToken !== null) return userHfToken;
  return _loadByokKey(
    HF_TOKEN_STORE,
    () => userHfToken,
    (v) => { userHfToken = v; },
  );
}

export async function setReplicateToken(token) {
  return _saveByokKey(REPLICATE_TOKEN_STORE, token, (v) => { userReplicateToken = v; });
}

export async function getReplicateToken() {
  if (userReplicateToken !== null) return userReplicateToken;
  return _loadByokKey(
    REPLICATE_TOKEN_STORE,
    () => userReplicateToken,
    (v) => { userReplicateToken = v; },
  );
}

// Preload all BYOK keys on startup so the first request can attach them.
const byokPreloadPromise = Promise.all([getGeminiKey(), getHfToken(), getReplicateToken()]).catch(() => {});

// Async snapshot: waits until preloaded keys are actually in memory.
// Fixes the race where the Generate screen read keys before they loaded.
export async function getByokSnapshotAsync() {
  await byokPreloadPromise;
  return getByokSnapshot();
}

// Returns a snapshot of all BYOK keys (for the Settings screen status row).
export function getByokSnapshot() {
  return {
    gemini: userGeminiKey || '',
    huggingface: userHfToken || '',
    replicate: userReplicateToken || '',
  };
}

export async function setCustomServerUrl(url) {
  // Sanitize before saving: auto-prepend https:// if missing, strip trailing
  // slashes, strip any /api/health suffix the user might have pasted.
  const cleaned = sanitizeCustomUrl(url);
  if (!cleaned) {
    await AsyncStorage.removeItem(CUSTOM_SERVER_KEY);
    customServerUrl = null;
  } else {
    await AsyncStorage.setItem(CUSTOM_SERVER_KEY, cleaned);
    customServerUrl = cleaned;
  }
  // Reset baseUrl so next discovery uses the new setting
  baseUrl = null;
}

// Cleans up what the user typed in Settings:
//   "  frogpaper-mobile.onrender.com/  "  ->  "https://frogpaper-mobile.onrender.com"
//   "https://frogpaper-mobile.onrender.com/api/health"  ->  "https://frogpaper-mobile.onrender.com"
//   "  http://192.168.1.20:5000/  "  ->  "http://192.168.1.20:5000"
export function sanitizeCustomUrl(url) {
  if (typeof url !== 'string') return '';
  let value = url.trim();
  if (!value) return '';
  // Auto-prepend https:// if no scheme is present
  if (!/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
  }
  // Strip stray keyboard punctuation that often tags along when pasting
  value = value.replace(/[`'"]+$/, '');
  // Strip any /api/* suffix the user might have copied along with the URL
  value = value.replace(/\/api\/?(health)?\/?$/i, '');
  // Strip trailing slashes
  while (value.endsWith('/')) {
    value = value.slice(0, -1);
  }
  return value;
}

export async function getCustomServerUrl() {
  if (customServerUrl !== null) {
    return customServerUrl;
  }
  try {
    const saved = await AsyncStorage.getItem(CUSTOM_SERVER_KEY);
    // Sanitize on read too - in case an unsanitized URL was saved by an
    // older build. Strips trailing slashes, fixes missing https://, etc.
    customServerUrl = saved ? sanitizeCustomUrl(saved) : null;
    return customServerUrl;
  } catch (error) {
    return null;
  }
}

// Load custom URL on startup
getCustomServerUrl().catch(() => {});

function candidateBaseUrls() {
  if (customServerUrl) {
    return [customServerUrl];
  }
  
  if (Platform.OS === 'web') {
    // A deployed web build has no localhost backend - it must use the cloud
    // server like a shipped native app. `expo start --web` dev keeps the
    // local Flask server as the first candidate, cloud as fallback.
    return __DEV__
      ? [`http://localhost:${PORT}`, CLOUD_SERVER_URL]
      : [CLOUD_SERVER_URL];
  }
  if (Platform.OS === 'android') {
    // LAN first (development), then the emulator, then the real backend. The
    // cloud entry is last so a dev machine still prefers its own server, but it
    // is always present - a shipped app must never end up with no candidate.
    return [
      devHostLanUrl(),
      `http://${EMULATOR_ALIAS}:${PORT}`,
      `http://localhost:${PORT}`,
      CLOUD_SERVER_URL,
    ].filter(Boolean);
  }
  // iOS
  return [devHostLanUrl(), `http://localhost:${PORT}`, CLOUD_SERVER_URL].filter(Boolean);
}

let baseUrl = null;

async function probe(base, timeoutMs) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(`${base}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch (error) {
    return false;
  }
}

// Tries each candidate URL and remembers the first one that answers /api/health.
export async function discoverBaseUrl(timeoutMs = 2500) {
  // Make sure we have the latest custom URL loaded before picking candidates
  if (customServerUrl === null) {
    await getCustomServerUrl();
  }
  const candidates = candidateBaseUrls();
  for (const candidate of candidates) {
    // the custom URL usually points at a cloud host that may be waking from
    // sleep - give it a much more patient timeout than the LAN probes
    // The owner's own address, and the cloud backend, may be waking from sleep;
    // a LAN probe should stay quick.
    const isPatient = candidate === customServerUrl || candidate === CLOUD_SERVER_URL;
    const timeout = isPatient ? Math.max(timeoutMs * 12, 30000) : timeoutMs;
    const reachable = await probe(candidate, timeout);
    if (reachable) {
      baseUrl = candidate;
      return baseUrl;
    }
  }
  // A cloud host asleep on the free tier can take up to a minute to answer
  // (Render cold starts measured at ~12-50 s). Retry the patient candidate once
  // more before handing back the cloud URL anyway - a later request can still
  // succeed once the instance is awake.
  const patientUrl = customServerUrl || CLOUD_SERVER_URL;
  const reachable = await probe(patientUrl, 30000);
  if (reachable) {
    baseUrl = patientUrl;
    return baseUrl;
  }
  // Nothing answered. Hand back the cloud backend rather than the first
  // candidate: a retry against a real server is useful, a retry against
  // localhost never is.
  baseUrl = CLOUD_SERVER_URL;
  return baseUrl;
}

export function getBaseUrl() {
  if (!baseUrl) {
    const candidates = candidateBaseUrls();
    baseUrl = candidates[candidates.length - 1] || CLOUD_SERVER_URL;
  }
  return baseUrl;
}

async function parseResponse(response) {
  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    // non-JSON body (e.g. a proxy error page) - fall through to status check
  }
  if (!response.ok) {
    const message =
      (payload && payload.error && payload.error.message) ||
      `Request failed (HTTP ${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    // The backend attaches a plain-language "cause" (e.g. which provider
    // failed and why) - keep it so screens can show the real reason.
    if (payload && payload.error && payload.error.details) {
      error.details = payload.error.details;
    }
    throw error;
  }
  return payload;
}

// Distinguishes the two ways a request can fail:
//   - "offline": nothing came back at all (DNS failure, refused connection,
//     our own timeout). No HTTP status - the request may well work later.
//   - "server error": the backend answered with 4xx/5xx, which parseResponse
//     carries on error.status. That is a verdict about THIS request, so
//     retrying it blindly only burns provider quota.
// The generation queue holds only the offline kind.
export function isOfflineError(error) {
  return !error || error.status === undefined || error.status === null;
}

async function request(path, options = {}) {
  const base = getBaseUrl();
  // A cold start can reach the first screen before the startup AsyncStorage
  // read has cached the access key. Wait for it here so those requests (and
  // the image URLs built from the same cached key afterwards) still carry
  // the key on a server where it is armed.
  await accessKeyPreloadPromise;
  // Wait for the id too: the very first generate must already be attributable.
  await deviceIdPreloadPromise;
  const { signal, timeoutMs, ...fetchOptions } = options;
  const headers = { 'Content-Type': 'application/json' };

  // Add access key to headers if configured
  if (accessKey) {
    headers['X-Access-Key'] = accessKey;
  }

  // Identifies this install, so only this phone can collect the pictures it made.
  // Re-resolved each call so a recovery key set mid-session takes effect.
  deviceId = await getDeviceId();
  if (deviceId) {
    headers['X-Device-Id'] = deviceId;
  }

  // Attach BYOK keys only where the backend actually consumes them: the
  // provider list (so saved keys can be reported as Ready) and generation.
  // Sending secrets to unrelated endpoints only widens the exposure surface.
  const byokEndpoint = path === '/api/providers' || path === '/api/generate';
  if (byokEndpoint) {
    if (userGeminiKey) {
      headers['X-Gemini-Key'] = userGeminiKey;
    }
    if (userHfToken) {
      headers['X-Hf-Token'] = userHfToken;
    }
    if (userReplicateToken) {
      headers['X-Replicate-Token'] = userReplicateToken;
    }
  }

  // 60s safety timeout so the UI can never spin forever; callers that pass
  // their own AbortController signal (e.g. generate cancel) keep full control.
  // A caller-supplied timeoutMs (generate uses 180s for peak-hour queues)
  // overrides the default.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 60000);
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      headers,
      ...fetchOptions,
      signal: signal || controller.signal,
    });
    return parseResponse(response);
  } catch (error) {
    // Quiet failures are worth keeping: record everything except the app's own
    // offline/cancel noise (the error log filters those out) so the owner can
    // show me what actually went wrong later.
    recordError(error, path);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  async health() {
    if (!baseUrl) {
      await discoverBaseUrl();
    }
    return request('/api/health');
  },
  providers: () => request('/api/providers'),
  generate: ({ prompt, negativePrompt, width = 1080, height = 1920, seed, provider, timeoutMs, signal }) =>
    request('/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
        width,
        height,
        ...(seed !== undefined && seed !== null ? { seed } : {}),
        ...(provider ? { provider } : {}),
      }),
      timeoutMs,
      signal,
    }),
  recentPrompts: (limit = 8) =>
    request(`/api/prompts/recent?limit=${limit}`),
  gallery: (limit = 200) => request(`/api/gallery?limit=${limit}`),
  imageDetail: (filename) =>
    request(`/api/gallery/${encodeURIComponent(filename)}`),
  deleteImage: (filename) =>
    request(`/api/gallery/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),
  uploadImage: async (asset) => {

    // Loaded lazily: the headless check scripts stub the native modules, and a
    // top-level import of expo/fetch would drag the native runtime into them.
    // eslint-disable-next-line global-require
    const { fetch: expoFetch } = require('expo/fetch');
    // eslint-disable-next-line global-require
    const { File } = require('expo-file-system');
    const base = getBaseUrl();
    // Same startup race as request(): the first upload must not go out before
    // the saved access key has been read from AsyncStorage.
    await accessKeyPreloadPromise;
    const form = new FormData();
    if (Platform.OS === 'web') {
      // web: turn the local blob/data URI into a real Blob part
      const blob = await (await fetch(asset.uri)).blob();
      form.append('file', blob, asset.fileName || 'upload.jpg');
    } else {
      // Native: this React Native version rejects the legacy {uri,name,type}
      // descriptor with "Unsupported FormDataPart implementation", so the form
      // gets a real File object instead.
      form.append('file', new File(asset.uri), asset.fileName || 'upload.jpg');
    }
    // NOTE: no Content-Type header - fetch sets the multipart boundary
    const headers = {};
    if (accessKey) {
      headers['X-Access-Key'] = accessKey;
    }
    const uploadDeviceId = (deviceId = await getDeviceId());
    if (uploadDeviceId) {
      headers['X-Device-Id'] = uploadDeviceId;
    }
    // expo/fetch is the implementation that understands a File part.
    const response = await expoFetch(`${base}/api/gallery/upload`, {
      method: 'POST',
      headers,
      body: form,
    });
    return parseResponse(response);
  },
  // "Add text" overlay. Two shapes, matching the backend route:
  //   - { filename }            -> JSON, for a server-gallery image this
  //     install owns (the backend reads it straight out of storage).
  //   - { localUri, fileName }  -> multipart upload, for a phone-gallery
  //     image the server has never seen.
  // Both return { image: { mime_type, width, height, data_base64 } }.
  addText: async ({ filename, localUri, fileName, text, position, color, font, fontSize, x, y, orientation }) => {
    const base = getBaseUrl();
    await accessKeyPreloadPromise;
    await deviceIdPreloadPromise;
    const headers = {};
    if (accessKey) {
      headers['X-Access-Key'] = accessKey;
    }
    deviceId = await getDeviceId();
    if (deviceId) {
      headers['X-Device-Id'] = deviceId;
    }

    if (filename && !localUri) {
      return request('/api/text', {
        method: 'POST',
        body: JSON.stringify({
          filename,
          text,
          ...(position ? { position } : {}),
          ...(color ? { color } : {}),
          ...(font ? { font } : {}),
          ...(fontSize ? { font_size: fontSize } : {}),
          ...(x != null ? { x } : {}),
          ...(y != null ? { y } : {}),
          ...(orientation ? { orientation } : {}),
        }),
      });
    }

    // eslint-disable-next-line global-require
    const { fetch: expoFetch } = require('expo/fetch');
    // eslint-disable-next-line global-require
    const { File } = require('expo-file-system');
    const form = new FormData();
    if (Platform.OS === 'web') {
      const blob = await (await fetch(localUri)).blob();
      form.append('file', blob, fileName || 'wallpaper.jpg');
    } else {
      form.append('file', new File(localUri), fileName || 'wallpaper.jpg');
    }
    form.append('text', text);
    if (position) {
      form.append('position', position);
    }
    if (color) {
      form.append('color', color);
    }
    if (font) {
      form.append('font', font);
    }
    if (fontSize) {
      form.append('font_size', String(fontSize));
    }
    if (x != null) {
      form.append('x', String(x));
    }
    if (y != null) {
      form.append('y', String(y));
    }
    if (orientation) {
      form.append('orientation', orientation);
    }
    const response = await expoFetch(`${base}/api/text`, {
      method: 'POST',
      headers,
      body: form,
    });
    return parseResponse(response);
  },
  // <Image source={{ uri }}> and File.downloadFileAsync (save, set-as-wallpaper,
  // daily wallpaper) cannot send headers, so the backend also accepts the key
  // as ?key=... on /api/images/* only. With no key set the URL is unchanged.
  imageUrl: (filename) => {
    const url = `${getBaseUrl()}/api/images/${encodeURIComponent(filename)}`;
    const parts = [];
    if (accessKey) {
      parts.push(`key=${encodeURIComponent(accessKey)}`);
    }
    const id = deviceId || deviceIdIfLoaded();
    if (id) {
      parts.push(`device=${encodeURIComponent(id)}`);
    }
    return parts.length ? `${url}?${parts.join('&')}` : url;
  },
};

export default api;
