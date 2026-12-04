/**
 * Named sessions: a saved snapshot of a whole working setup.
 *
 * The desktop app keeps named sessions (session_manager.py) so a half-finished
 * wallpaper - every picker choice, the recipe slots, the Generate screen's
 * prompt/size/seed/engine - can be closed and picked up again exactly. This is
 * the phone's version, kept entirely on the device in AsyncStorage.
 *
 * A session is one flat object. The Build half uses the builder's own field
 * names (mode, subject, style, ... plus recipeName/recipeValues); the Generate
 * half uses prompt/negative/presetId/seed/providerId. Either screen may save -
 * Generate also folds in the persisted Build selection, so a session saved
 * there still restores the Build rows.
 *
 * Like the other stores here, every function is safe to call at any time: a
 * missing or damaged value reads back as empty and a failed write is
 * swallowed, so the screens around it keep working.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BUILDER_FIELDS } from './builderMemory';

export const SESSIONS_KEY = '@frogpaper/sessions';

// A session is a shortcut back to a good setup, not an archive: a modest cap
// keeps the list short and the whole-store rewrite cheap.
export const SESSION_LIMIT = 30;

const NAME_LIMIT = 60;
const TEXT_LIMIT = 2000;
const VALUE_LIMIT = 80;
const RECIPE_VALUE_LIMIT = 20;
const SLOT_LIMIT = 40;

// Fields the Generate screen owns. presetId is the size preset id, seed the
// seed text, providerId the engine id.
export const GENERATE_FIELDS = ['prompt', 'negative', 'presetId', 'seed', 'providerId'];

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cap(value, limit) {
  const text = clean(value);
  return text.length > limit ? text.slice(0, limit) : text;
}

function sameName(a, b) {
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

// Newest first; anything missing a timestamp sorts to the end.
function newestFirst(list) {
  return [...list].sort((a, b) => {
    const left = clean(a.savedAt);
    const right = clean(b.savedAt);
    if (left === right) {
      return 0;
    }
    if (!left) {
      return 1;
    }
    if (!right) {
      return -1;
    }
    return left < right ? 1 : -1;
  });
}

function cleanRecipeValues(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const out = {};
  const slots = Object.keys(raw).slice(0, SLOT_LIMIT);
  for (const slot of slots) {
    const name = clean(slot).slice(0, VALUE_LIMIT);
    const value = cap(raw[slot], RECIPE_VALUE_LIMIT);
    if (name && value) {
      out[name] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Reduce a stored or incoming session to the known fields. Unknown keys are
 * dropped, strings are trimmed and capped, and empty values are removed - so
 * "absent" always means "the setup did not set this".
 */
export function sanitiseSession(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const session = {
    id: cap(raw.id, VALUE_LIMIT),
    name: cap(raw.name, NAME_LIMIT),
    savedAt: cap(raw.savedAt, VALUE_LIMIT),
  };
  BUILDER_FIELDS.forEach((field) => {
    const value = cap(raw[field], VALUE_LIMIT);
    if (value) {
      session[field] = value;
    }
  });
  const recipeValues = cleanRecipeValues(raw.recipeValues);
  const recipeName = cap(raw.recipeName, NAME_LIMIT);
  if (recipeName) {
    session.recipeName = recipeName;
    if (recipeValues) {
      session.recipeValues = recipeValues;
    }
  }
  GENERATE_FIELDS.forEach((field) => {
    const limit = field === 'prompt' || field === 'negative' ? TEXT_LIMIT : VALUE_LIMIT;
    const value = cap(raw[field], limit);
    if (value) {
      session[field] = value;
    }
  });
  return session.name ? session : null;
}

export function sanitiseSessionList(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  return newestFirst(raw.map(sanitiseSession).filter(Boolean)).slice(0, SESSION_LIMIT);
}

/**
 * Does this session carry anything the Build screen can restore? A session
 * saved on Generate folds in the persisted Build selection, so it usually
 * does; a session with only Generate fields leaves Build untouched.
 */
export function sessionHasBuildFields(session) {
  const safe = sanitiseSession(session);
  if (!safe) {
    return false;
  }
  return BUILDER_FIELDS.some((field) => safe[field]) || Boolean(safe.recipeName);
}

// Every Build field, present ones filled and absent ones empty - what the
// Build screen sets its selection to for an exact restore.
export function sessionBuildSelection(session) {
  const safe = sanitiseSession(session) || {};
  const out = {};
  BUILDER_FIELDS.forEach((field) => {
    out[field] = safe[field] || '';
  });
  return out;
}

// The recipe a session restores, in the shape the Build screen keeps: name +
// slot values. Null when the session used the normal builder.
export function sessionRecipe(session) {
  const safe = sanitiseSession(session);
  if (!safe || !safe.recipeName) {
    return null;
  }
  return { name: safe.recipeName, values: safe.recipeValues || {} };
}

// Only the Generate fields the session actually carries.
export function sessionGenerateFields(session) {
  const safe = sanitiseSession(session) || {};
  const out = {};
  GENERATE_FIELDS.forEach((field) => {
    if (safe[field]) {
      out[field] = safe[field];
    }
  });
  return out;
}

/**
 * A name for a blank save: "Mode · Subject" when the Build rows know one,
 * otherwise the first few words of the prompt. '' when there is nothing to
 * name yet.
 */
export function defaultSessionName(fields) {
  const source = fields && typeof fields === 'object' ? fields : {};
  const parts = [clean(source.mode), clean(source.subject)].filter(Boolean);
  if (parts.length > 0) {
    const name = parts.join(' · ');
    return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 1)}…` : name;
  }
  const text = clean(source.prompt);
  if (!text) {
    return '';
  }
  const words = text.split(/\s+/).slice(0, 5).join(' ');
  return words.length > 40 ? `${words.slice(0, 39)}…` : words;
}

// The one-line summary under a session's name in the list.
export function sessionSummary(session) {
  const safe = sanitiseSession(session);
  if (!safe) {
    return '';
  }
  const parts = [safe.mode, safe.subject, safe.style].map(clean).filter(Boolean);
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  const text = clean(safe.prompt);
  if (!text) {
    return 'Saved setup';
  }
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

function makeId() {
  return `s${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

async function readList() {
  try {
    const raw = await AsyncStorage.getItem(SESSIONS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

async function writeList(list) {
  try {
    await AsyncStorage.setItem(SESSIONS_KEY, JSON.stringify(list));
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * All sessions, newest first.
 */
export async function listSessions() {
  return sanitiseSessionList(await readList());
}

/**
 * Save a session. A blank name falls back to defaultSessionName(fields); a
 * name that already exists (any case) replaces that session - that is the
 * "overwrite" half of save-or-overwrite. Returns { ok, reason, message,
 * session }.
 */
export async function saveSession(name, fields) {
  const safeName = cap(name, NAME_LIMIT) || defaultSessionName(fields);
  if (!safeName) {
    return {
      ok: false,
      reason: 'name',
      message: 'Name the session, or pick a few options first.',
    };
  }
  const candidate = sanitiseSession({ ...(fields || {}), name: safeName });
  if (!candidate || !sessionHasAnyField(candidate)) {
    return {
      ok: false,
      reason: 'empty',
      message: 'There is nothing to save yet - pick a few options or write a prompt first.',
    };
  }
  const existing = await readList();
  const kept = existing.filter((item) => {
    const safe = sanitiseSession(item);
    return safe && !sameName(safe.name, safeName);
  });
  const session = {
    ...candidate,
    id: makeId(),
    savedAt: new Date().toISOString(),
  };
  const next = sanitiseSessionList([session, ...kept]);
  const stored = await writeList(next);
  if (!stored) {
    return { ok: false, reason: 'storage', message: 'Could not save that session on this phone.' };
  }
  return { ok: true, session: next.find((item) => item.id === session.id) };
}

function sessionHasAnyField(session) {
  return (
    BUILDER_FIELDS.some((field) => session[field]) ||
    Boolean(session.recipeName) ||
    GENERATE_FIELDS.some((field) => session[field])
  );
}

/**
 * Remove one session by id. Returns true when something was removed.
 */
export async function deleteSession(id) {
  const wanted = clean(id);
  const current = await readList();
  const next = current.filter((item) => {
    const safe = sanitiseSession(item);
    return safe && safe.id !== wanted;
  });
  if (next.length === current.length) {
    return false;
  }
  return writeList(next);
}

export default {
  SESSIONS_KEY,
  SESSION_LIMIT,
  GENERATE_FIELDS,
  sanitiseSession,
  sanitiseSessionList,
  sessionHasBuildFields,
  sessionBuildSelection,
  sessionRecipe,
  sessionGenerateFields,
  defaultSessionName,
  sessionSummary,
  listSessions,
  saveSession,
  deleteSession,
};
