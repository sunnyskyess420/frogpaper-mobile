// Image dimension cache for the gallery ratio filter.
//
// Real pixel size is only knowable by reading the file, so we probe each image
// once with RN's Image.getSize and remember the answer on disk - the ratio
// filter then works instantly on every later visit. Probing is best-effort:
// failures just mean that image stays out of ratio views, like the desktop's
// PIL-open failures.
import { Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const DIMS_KEY = '@frogpaper/imageDims';
const MAX_DIMS = 800;

// filename -> { width, height }; loaded lazily, persisted as we go.
const dims = new Map();
const pending = new Set();
const listeners = new Set();
let hydrated = false;
let queue = Promise.resolve();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      // a listener throwing must not break probing
    }
  });
}

async function hydrate() {
  if (hydrated) {
    return;
  }
  hydrated = true;
  try {
    const raw = await AsyncStorage.getItem(DIMS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([name, d]) => {
        if (d && Number.isFinite(d.width) && Number.isFinite(d.height)) {
          dims.set(name, { width: d.width, height: d.height });
        }
      });
    }
  } catch (err) {
    // unreadable cache - probing just starts over
  }
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) {
    return;
  }
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    try {
      // Bound the cache: keep the most recent MAX_DIMS entries.
      const entries = [...dims.entries()].slice(-MAX_DIMS);
      dims.clear();
      entries.forEach(([k, v]) => dims.set(k, v));
      const obj = {};
      dims.forEach((v, k) => {
        obj[k] = v;
      });
      await AsyncStorage.setItem(DIMS_KEY, JSON.stringify(obj));
    } catch (err) {
      // storage hiccup - the in-memory map still works this session
    }
  }, 1500);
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

// Probe one image and cache the result. Serialised through `queue` so a big
// gallery does not fire hundreds of concurrent reads.
function probeOne(filename, uri) {
  if (!filename || pending.has(filename) || dims.has(filename)) {
    return Promise.resolve(dims.get(filename) || null);
  }
  pending.add(filename);
  queue = queue.then(async () => {
    const size = await getSize(uri);
    pending.delete(filename);
    if (size && size.width > 0 && size.height > 0) {
      dims.set(filename, size);
      scheduleSave();
      notify();
    }
    return size;
  });
  return queue;
}

// Kick off background probing for every item whose dims we do not know yet.
// uriFor(item) must return a loadable URI (file:// or https). Returns nothing;
// subscribe() fires as results land.
export function ensureDimensions(items, uriFor) {
  hydrate();
  (items || []).forEach((item) => {
    const filename = item && item.filename;
    if (!filename || dims.has(filename) || pending.has(filename)) {
      return;
    }
    const uri = typeof uriFor === 'function' ? uriFor(item) : null;
    if (uri) {
      probeOne(filename, uri);
    }
  });
}

export function getDimensions(filename) {
  return dims.get(filename) || null;
}

export function subscribeDimensions(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Test hook: reset all state.
export function __resetDimensions() {
  dims.clear();
  pending.clear();
  hydrated = false;
  queue = Promise.resolve();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

export default { ensureDimensions, getDimensions, subscribeDimensions };
