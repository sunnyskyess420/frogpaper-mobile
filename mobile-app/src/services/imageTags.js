// Tags on wallpapers.
//
// The desktop app lets the owner tag a picture and filter every gallery view by
// that tag. This is the phone's version, kept entirely on the device: a map of
// filename -> [tag, ...] in AsyncStorage, keyed by the same filename the gallery,
// Detail screen and favourites list already use.
//
// Tags are normalised to lower case and single spaces so "Night Sky", "night
// sky" and "#night  sky" are one tag. Order is the order they were added.
//
// Everything here is best-effort and pure where it can be: a malformed store
// degrades to "no tags", and the helpers that take a map return a fresh object
// instead of mutating the caller's.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const IMAGE_TAGS_KEY = '@frogpaper/image_tags';

// A tag is a label, not a note: short, few per picture, and a hard ceiling on
// the whole store so a runaway loop cannot fill the phone.
export const MAX_TAGS_PER_IMAGE = 8;
export const MAX_TAG_LENGTH = 24;
export const MAX_IMAGES = 4000;
export const MAX_TAG_COUNT = 300;

// Normalise one tag. Returns '' for anything unusable, so callers can simply
// skip empty results.
export function cleanTag(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const text = value
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!text) {
    return '';
  }
  return text.slice(0, MAX_TAG_LENGTH).trim();
}

// Clean a list: usable tags only, de-duplicated, capped. Never throws.
export function sanitiseTags(list) {
  if (!Array.isArray(list)) {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const tag = cleanTag(item);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
      if (out.length >= MAX_TAGS_PER_IMAGE) {
        break;
      }
    }
  }
  return out;
}

function cleanName(name) {
  return typeof name === 'string' ? name.trim() : '';
}

// Drop keys that are empty, arrays that end up empty, and anything over the
// store ceilings. A filename that no longer exists is pruned separately, by
// pruneTagMap, because only the gallery knows what exists.
export function sanitiseTagMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  const names = Object.keys(raw);
  for (const name of names) {
    const key = cleanName(name);
    if (!key) {
      continue;
    }
    const tags = sanitiseTags(raw[name]);
    if (tags.length === 0) {
      continue;
    }
    out[key] = tags;
    if (Object.keys(out).length >= MAX_IMAGES) {
      break;
    }
  }
  return out;
}

export function tagsFor(map, name) {
  const key = cleanName(name);
  if (!key || !map || typeof map !== 'object') {
    return [];
  }
  return sanitiseTags(map[key]);
}

export function tagCount(map) {
  const safe = map && typeof map === 'object' ? map : {};
  return Array.isArray(Object.keys(safe)) ? Object.keys(safe).length : 0;
}

// Add one tag to one picture. A no-op (returning a fresh copy) when the tag is
// already there, when the picture is full, or when the input is unusable.
export function addTag(map, name, tag) {
  const key = cleanName(name);
  const value = cleanTag(tag);
  const base = sanitiseTagMap(map);
  if (!key || !value) {
    return base;
  }
  const current = base[key] || [];
  if (current.includes(value) || current.length >= MAX_TAGS_PER_IMAGE) {
    return base;
  }
  return { ...base, [key]: [...current, value] };
}

export function removeTag(map, name, tag) {
  const key = cleanName(name);
  const value = cleanTag(tag);
  const base = sanitiseTagMap(map);
  if (!key || !base[key]) {
    return base;
  }
  const next = base[key].filter((item) => item !== value);
  const copy = { ...base };
  if (next.length === 0) {
    delete copy[key];
  } else {
    copy[key] = next;
  }
  return copy;
}

// Replace a picture's tags wholesale - what the tag sheet does when the owner
// finishes editing.
export function setTags(map, name, tags) {
  const key = cleanName(name);
  const base = sanitiseTagMap(map);
  if (!key) {
    return base;
  }
  const clean = sanitiseTags(tags);
  const copy = { ...base };
  if (clean.length === 0) {
    delete copy[key];
  } else {
    copy[key] = clean;
  }
  return copy;
}

// Apply one tag to many pictures (the bulk "Tag" action). `mode` is 'add' or
// 'remove'; anything else is treated as 'add'.
export function tagImages(map, names, tag, mode = 'add') {
  const list = Array.isArray(names) ? names : [];
  let next = sanitiseTagMap(map);
  for (const name of list) {
    next = mode === 'remove' ? removeTag(next, name, tag) : addTag(next, name, tag);
  }
  return next;
}

// Every picture carrying a tag. Used by the filter chips and by tests.
export function imagesWithTag(map, tag) {
  const value = cleanTag(tag);
  const base = sanitiseTagMap(map);
  if (!value) {
    return [];
  }
  return Object.keys(base).filter((name) => base[name].includes(value));
}

// The distinct tags with how many pictures carry each, most used first, then
// alphabetical - the order the gallery chips read best in.
export function tagSummary(map) {
  const base = sanitiseTagMap(map);
  const counts = new Map();
  Object.keys(base).forEach((name) => {
    base[name].forEach((tag) => {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    });
  });
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, MAX_TAG_COUNT);
}

// Keep only tags for pictures that still exist. Only call this with the full
// list of names - a partial list (for example the server's first 200) would
// silently drop tags for everything not loaded.
export function pruneTagMap(map, existingNames) {
  const existing = new Set((Array.isArray(existingNames) ? existingNames : []).map(cleanName));
  const base = sanitiseTagMap(map);
  const out = {};
  Object.keys(base).forEach((name) => {
    if (existing.has(name)) {
      out[name] = base[name];
    }
  });
  return out;
}

// Merge tags into one picture and report whether anything changed, so the UI
// can skip a write on a no-op edit.
export function mergeTags(map, name, tags) {
  const before = tagsFor(map, name);
  const after = sanitiseTags([...before, ...(Array.isArray(tags) ? tags : [])]);
  if (before.length === after.length && before.every((tag, i) => tag === after[i])) {
    return { map: sanitiseTagMap(map), changed: false };
  }
  return { map: setTags(map, name, after), changed: true };
}

// --- the tag sheet's editing state ------------------------------------------
// Kept here rather than in the screen so the add/remove transitions can be
// tested without mounting React. The sheet holds the tags as they will look when
// the owner taps Done, plus what to add and what to remove on save.

export function makeTagSheet(names, tags) {
  const original = sanitiseTags(tags);
  return {
    names: [...new Set((Array.isArray(names) ? names : []).filter(Boolean))],
    tags: original,
    original,
    added: [],
    removed: [],
    draft: '',
  };
}

export function sheetAddTag(sheet, raw) {
  if (!sheet) {
    return sheet;
  }
  const tag = cleanTag(typeof raw === 'string' ? raw : sheet.draft);
  if (!tag || sheet.tags.includes(tag) || sheet.tags.length >= MAX_TAGS_PER_IMAGE) {
    return { ...sheet, draft: '' };
  }
  // Re-adding a tag that was already on the picture cancels its removal; a
  // brand-new tag is recorded so save knows to add it.
  const wasOriginal = Array.isArray(sheet.original) && sheet.original.includes(tag);
  return {
    ...sheet,
    draft: '',
    tags: [...sheet.tags, tag],
    added: wasOriginal ? sheet.added : [...sheet.added.filter((item) => item !== tag), tag],
    removed: sheet.removed.filter((item) => item !== tag),
  };
}

export function sheetRemoveTag(sheet, tag) {
  const value = cleanTag(tag);
  if (!sheet || !value) {
    return sheet;
  }
  // A tag that was only pending here never reached the picture, so removing it
  // must not queue a removal on save.
  const wasPending = Array.isArray(sheet.added) && sheet.added.includes(value);
  return {
    ...sheet,
    tags: sheet.tags.filter((item) => item !== value),
    added: sheet.added.filter((item) => item !== value),
    removed:
      wasPending || sheet.removed.includes(value) ? sheet.removed : [...sheet.removed, value],
  };
}

async function persist(map) {
  const safe = sanitiseTagMap(map);
  try {
    if (Object.keys(safe).length === 0) {
      await AsyncStorage.removeItem(IMAGE_TAGS_KEY);
    } else {
      await AsyncStorage.setItem(IMAGE_TAGS_KEY, JSON.stringify(safe));
    }
  } catch (err) {
    // A failed write costs the tags on the next launch, nothing more.
  }
  return safe;
}

// The whole store. Never throws; a damaged value reads as empty.
export async function loadTagMap() {
  try {
    const raw = await AsyncStorage.getItem(IMAGE_TAGS_KEY);
    return raw ? sanitiseTagMap(JSON.parse(raw)) : {};
  } catch (err) {
    return {};
  }
}

export async function saveTagMap(map) {
  return persist(map);
}

// Add a tag to one picture and write the result. Returns { map, changed }.
export async function tagImage(name, tag) {
  const map = await loadTagMap();
  const next = addTag(map, name, tag);
  const changed = JSON.stringify(next) !== JSON.stringify(map);
  if (changed) {
    await persist(next);
  }
  return { map: next, changed };
}

export async function untagImage(name, tag) {
  const map = await loadTagMap();
  const next = removeTag(map, name, tag);
  const changed = JSON.stringify(next) !== JSON.stringify(map);
  if (changed) {
    await persist(next);
  }
  return { map: next, changed };
}

// Bulk add/remove, one read and one write for the whole selection.
export async function tagImageList(names, tag, mode = 'add') {
  const map = await loadTagMap();
  const next = tagImages(map, names, tag, mode);
  const changed = JSON.stringify(next) !== JSON.stringify(map);
  if (changed) {
    await persist(next);
  }
  return { map: next, changed };
}

// Save the edited tag list of one picture (the tag sheet's "Done").
export async function saveImageTags(name, tags) {
  const map = await loadTagMap();
  const next = setTags(map, name, tags);
  await persist(next);
  return { map: next };
}

export async function pruneTags(existingNames) {
  const map = await loadTagMap();
  const next = pruneTagMap(map, existingNames);
  if (Object.keys(next).length !== Object.keys(map).length) {
    await persist(next);
  }
  return next;
}

// Drop the tags of pictures that were just deleted. One read and one write for
// a bulk delete; returns the new map so the caller can update its state.
export async function forgetImages(names) {
  const list = (Array.isArray(names) ? names : [names]).map(cleanName).filter(Boolean);
  const map = await loadTagMap();
  if (list.length === 0) {
    return { map, changed: false };
  }
  const next = { ...map };
  let changed = false;
  list.forEach((name) => {
    if (Object.prototype.hasOwnProperty.call(next, name)) {
      delete next[name];
      changed = true;
    }
  });
  if (changed) {
    await persist(next);
  }
  return { map: next, changed };
}

// Remove one tag from every picture that carries it - the tag manager's
// delete. Pure: returns the cleaned map.
export function removeTagEverywhere(map, tag) {
  const value = cleanTag(tag);
  const base = sanitiseTagMap(map);
  if (!value) {
    return base;
  }
  const next = {};
  Object.keys(base).forEach((name) => {
    const tags = base[name].filter((item) => item !== value);
    if (tags.length > 0) {
      next[name] = tags;
    }
  });
  return next;
}

// Untag every picture carrying `tag`, one read and one write. Returns
// { map, changed, count } where count is how many pictures lost the tag.
export async function forgetTag(tag) {
  const map = await loadTagMap();
  const count = imagesWithTag(map, tag).length;
  const next = removeTagEverywhere(map, tag);
  const changed = JSON.stringify(next) !== JSON.stringify(map);
  if (changed) {
    await persist(next);
  }
  return { map: next, changed, count };
}

export default {
  IMAGE_TAGS_KEY,
  MAX_TAGS_PER_IMAGE,
  MAX_TAG_LENGTH,
  cleanTag,
  sanitiseTags,
  sanitiseTagMap,
  tagsFor,
  addTag,
  removeTag,
  setTags,
  tagImages,
  imagesWithTag,
  tagSummary,
  pruneTagMap,
  mergeTags,
  loadTagMap,
  saveTagMap,
  tagImage,
  untagImage,
  tagImageList,
  saveImageTags,
  pruneTags,
  forgetImages,
  removeTagEverywhere,
  forgetTag,
  makeTagSheet,
  sheetAddTag,
  sheetRemoveTag,
};
