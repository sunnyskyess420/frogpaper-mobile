/**
 * Pinned ("favourite") options for the Build screen's pickers.
 *
 * The desktop app lets the owner star a dropdown entry so it floats into a
 * "★ Favourites" section at the top of that dropdown. This is the phone's
 * version: a map of bank -> [value, ...] in AsyncStorage, keyed by the Build
 * row ("style", "mood", ...). Order inside a bank is the order the pins were
 * made, so the favourite the owner reaches for first can sit first.
 *
 * Everything here is best-effort and pure where it can be: a malformed store
 * degrades to "no pins", and the helpers return fresh objects instead of
 * mutating the caller's - the same contract as imageTags.js.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const BUILDER_PINS_KEY = '@frogpaper/builderPins';

// A pin is a shortcut, not a second copy of the bank: the ceiling only bounds
// a corrupted store (the largest bank has 60 options). Values are option
// strings, so they share the composer's length cap.
export const MAX_PINS_PER_BANK = 60;
export const MAX_PIN_BANKS = 24;
const VALUE_LIMIT = 80;

function clean(value) {
  return typeof value === 'string' ? value.trim().slice(0, VALUE_LIMIT) : '';
}

function key(value) {
  return clean(value).toLowerCase();
}

function cleanBank(name) {
  return typeof name === 'string' ? name.trim() : '';
}

/**
 * Keep only usable banks and values: trimmed, de-duplicated case-insensitively
 * (first spelling wins), in pin order, capped. Banks left empty are dropped.
 */
export function sanitisePinMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  const banks = Object.keys(raw);
  for (const name of banks) {
    const bank = cleanBank(name);
    const list = raw[name];
    if (!bank || !Array.isArray(list)) {
      continue;
    }
    const seen = new Set();
    const values = [];
    for (const item of list) {
      const value = clean(item);
      const id = key(item);
      if (!value || !id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      values.push(value);
      if (values.length >= MAX_PINS_PER_BANK) {
        break;
      }
    }
    if (values.length > 0) {
      out[bank] = values;
    }
    if (Object.keys(out).length >= MAX_PIN_BANKS) {
      break;
    }
  }
  return out;
}

// The pin list for one bank, always an array.
export function pinnedFor(map, bank) {
  const name = cleanBank(bank);
  const base = sanitisePinMap(map);
  if (!name || !Array.isArray(base[name])) {
    return [];
  }
  return [...base[name]];
}

// Case-insensitive membership, matching how the pickers compare names.
export function isPinned(map, bank, value) {
  const wanted = key(value);
  if (!wanted) {
    return false;
  }
  return pinnedFor(map, bank).some((item) => key(item) === wanted);
}

/**
 * Add a pin. Order is pin order: an already-pinned value keeps its place, a
 * new one lands at the end. Returns { map, pinned } - pinned is false when the
 * value was already there or the bank is full, so the caller can tell a real
 * change from a no-op.
 */
export function pinValue(map, bank, value) {
  const name = cleanBank(bank);
  const text = clean(value);
  const base = sanitisePinMap(map);
  if (!name || !text) {
    return { map: base, pinned: false };
  }
  const current = base[name] || [];
  if (current.some((item) => key(item) === key(text))) {
    return { map: base, pinned: false };
  }
  if (current.length >= MAX_PINS_PER_BANK) {
    return { map: base, pinned: false };
  }
  const next = { ...base, [name]: [...current, text] };
  return { map: next, pinned: true };
}

// Remove a pin. Dropping the last pin drops the bank key entirely.
export function unpinValue(map, bank, value) {
  const name = cleanBank(bank);
  const wanted = key(value);
  const base = sanitisePinMap(map);
  if (!name || !wanted || !Array.isArray(base[name])) {
    return { map: base, unpinned: false };
  }
  const next = base[name].filter((item) => key(item) !== wanted);
  const copy = { ...base };
  if (next.length === 0) {
    delete copy[name];
  } else {
    copy[name] = next;
  }
  return { map: copy, unpinned: true };
}

// One call for the star button: pin what is not pinned, unpin what is.
export function togglePin(map, bank, value) {
  if (isPinned(map, bank, value)) {
    return { ...unpinValue(map, bank, value), pinned: false };
  }
  return pinValue(map, bank, value);
}

async function persist(map) {
  const safe = sanitisePinMap(map);
  try {
    if (Object.keys(safe).length === 0) {
      await AsyncStorage.removeItem(BUILDER_PINS_KEY);
    } else {
      await AsyncStorage.setItem(BUILDER_PINS_KEY, JSON.stringify(safe));
    }
  } catch (err) {
    // A failed write costs the pins on the next launch, nothing more.
  }
  return safe;
}

// The whole store. Never throws; a damaged value reads as empty.
export async function loadPinMap() {
  try {
    const raw = await AsyncStorage.getItem(BUILDER_PINS_KEY);
    return raw ? sanitisePinMap(JSON.parse(raw)) : {};
  } catch (err) {
    return {};
  }
}

export async function savePinMap(map) {
  return persist(map);
}

// Pin or unpin and write in one step, like tagImage. Returns { map, changed,
// pinned } where pinned is the state after the call.
export async function togglePinValue(bank, value) {
  const map = await loadPinMap();
  const result = togglePin(map, bank, value);
  const changed = JSON.stringify(result.map) !== JSON.stringify(map);
  if (changed) {
    await persist(result.map);
  }
  return { map: result.map, changed, pinned: result.pinned };
}

export default {
  BUILDER_PINS_KEY,
  MAX_PINS_PER_BANK,
  sanitisePinMap,
  pinnedFor,
  isPinned,
  pinValue,
  unpinValue,
  togglePin,
  loadPinMap,
  savePinMap,
  togglePinValue,
};
