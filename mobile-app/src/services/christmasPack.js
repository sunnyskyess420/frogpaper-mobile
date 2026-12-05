// The Christmas pack: a curated subset of the Build screen's option banks that
// keeps every picker inside Christmas-friendly territory (snow, candlelight,
// red/green/gold, cozy scenes). Toggle it on the Build screen and every row's
// option sheet filters to the pack; Randomise draws only from pack values.
//
// Values are matched case-insensitively against the live bank lists, so a pack
// entry that no longer exists in keywordBank.json is silently skipped rather
// than breaking the sheet. Typing custom values still works - the pack only
// narrows the suggestion lists, it never blocks free text.
import PACK from '../data/christmasPack.json';

const packKeys = new Set(Object.keys(PACK).map((key) => key.toLowerCase()));

// The row keys whose option lists the pack narrows.
export const PACK_ROW_KEYS = ['mode', 'subject', 'setting', 'style', 'lighting', 'color', 'mood', 'atmosphere'];

export function packValues(key) {
  const list = PACK[key];
  return Array.isArray(list) ? list : [];
}

// Filter a row's option list to pack members, preserving the bank's order.
// Returns the input unchanged when the pack has no usable entries for the key.
export function filterPackOptions(key, options) {
  if (!packKeys.has(key.toLowerCase()) || !Array.isArray(options)) {
    return options;
  }
  const wanted = new Set(packValues(key).map((value) => String(value).toLowerCase()));
  if (wanted.size === 0) {
    return options;
  }
  const filtered = options.filter((option) => wanted.has(String(option).toLowerCase()));
  return filtered.length ? filtered : options;
}

// True when the current selection is a pack member (or free text, which we
// leave alone - the pack never invalidates what the user typed).
export function isPackValue(key, value) {
  if (!value) {
    return false;
  }
  const wanted = new Set(packValues(key).map((item) => String(item).toLowerCase()));
  return wanted.has(String(value).toLowerCase());
}

// A full random selection drawn only from pack values. Each key picks from the
// intersection of pack values and the live option list, so the result always
// composes cleanly; keys with no overlap are skipped.
export function christmasCombo(optionsByKey, rand = Math.random) {
  const combo = {};
  for (const key of PACK_ROW_KEYS) {
    const options = filterPackOptions(key, optionsByKey[key] || []);
    if (options.length) {
      combo[key] = options[Math.floor(rand() * options.length)];
    }
  }
  return combo;
}
