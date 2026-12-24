/**
 * A stable id for this install.
 *
 * It exists so a generated picture can only be collected by the phone that asked
 * for it. It is random, stored only on this phone, and carries nothing about the
 * person or the device - no model, no name, no advertising id. Deleting the app
 * deletes it, and a fresh install gets a new one.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const DEVICE_ID_KEY = '@frog' + 'paper_device_id';
// A user-chosen recovery key. On web the random id dies with the browser's
// site data, so Settings lets the user pin a memorable id instead - the same
// key on any browser or after a wipe maps back to the same server gallery.
const RECOVERY_KEY_STORE_KEY = '@frogpaper_recovery_key';

let cached = null;
let cachedOverride; // undefined = not read yet, null = none set

function randomId() {
  // 24 hex characters from Math.random - plenty for "is this the same phone",
  // and deliberately not derived from anything about the device.
  let out = '';
  while (out.length < 24) {
    out += Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, '0');
  }
  return `dev_${out.slice(0, 24)}`;
}

const RECOVERY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{4,64}$/;

async function loadOverride() {
  if (cachedOverride !== undefined) {
    return cachedOverride;
  }
  try {
    const stored = await AsyncStorage.getItem(RECOVERY_KEY_STORE_KEY);
    cachedOverride = stored && RECOVERY_KEY_PATTERN.test(stored) ? stored : null;
  } catch (error) {
    cachedOverride = null;
  }
  return cachedOverride;
}

/**
 * This install's id, creating one on first use. Never throws.
 * A recovery key set in Settings wins over the random id.
 */
export async function getDeviceId() {
  const override = await loadOverride();
  if (override) {
    cached = override;
    return cached;
  }
  if (cached) {
    return cached;
  }
  try {
    const stored = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (stored && stored.startsWith('dev_') && stored.length >= 8) {
      cached = stored;
      return cached;
    }
    const created = randomId();
    await AsyncStorage.setItem(DEVICE_ID_KEY, created);
    cached = created;
    return cached;
  } catch (error) {
    // A store that will not read is not a reason to fail a wallpaper.
    cached = cached || randomId();
    return cached;
  }
}

/**
 * The id if it has already been loaded, for synchronous callers (image URLs).
 */
export function deviceIdIfLoaded() {
  return cached;
}

/**
 * Pin (or clear, with null/'') the recovery key. Returns the key in effect.
 */
export async function setRecoveryKey(key) {
  const trimmed = (key || '').trim();
  if (!trimmed) {
    await AsyncStorage.removeItem(RECOVERY_KEY_STORE_KEY);
    cachedOverride = null;
    cached = null;
    return null;
  }
  if (!RECOVERY_KEY_PATTERN.test(trimmed)) {
    throw new Error('Use 4-64 letters, numbers, dots, dashes, underscores or colons.');
  }
  await AsyncStorage.setItem(RECOVERY_KEY_STORE_KEY, trimmed);
  cachedOverride = trimmed;
  cached = trimmed;
  return trimmed;
}

export async function getRecoveryKey() {
  return loadOverride();
}

export const DEVICE_ID_STORE_KEY = DEVICE_ID_KEY;
export const RECOVERY_KEY_STORE_KEY_EXPORT = RECOVERY_KEY_STORE_KEY;
