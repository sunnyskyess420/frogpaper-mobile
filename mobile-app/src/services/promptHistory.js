/**
 * Prompt history: a separate list of prompts used for generation.
 *
 * Unlike the old history (derived from gallery metadata), this storage is
 * independent of saved wallpapers. Deleting a prompt here does not delete the
 * wallpaper that generated it. Uses AsyncStorage on all platforms for simplicity.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const PROMPT_HISTORY_KEY = '@frogpaper/prompt_history';

// Keep the list reasonable; beyond this, oldest prompts are dropped.
export const PROMPT_HISTORY_LIMIT = 100;

const PROMPT_LIMIT = 2000;
const NEGATIVE_LIMIT = 500;

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cap(value, limit) {
  const text = clean(value);
  return text.length > limit ? text.slice(0, limit) : text;
}

function makeId() {
  return `h${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// Newest first
function newestFirst(list) {
  return [...list].sort((a, b) => {
    const left = clean(a.timestamp);
    const right = clean(b.timestamp);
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

function sanitiseEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const prompt = cap(raw.prompt, PROMPT_LIMIT);
  if (!prompt) {
    return null;
  }
  return {
    id: cap(raw.id, 50) || makeId(),
    prompt,
    negative_prompt: cap(raw.negative_prompt, NEGATIVE_LIMIT) || null,
    timestamp: cap(raw.timestamp, 50) || new Date().toISOString(),
  };
}

function sanitiseList(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  return newestFirst(raw.map(sanitiseEntry).filter(Boolean)).slice(0, PROMPT_HISTORY_LIMIT);
}

async function readList() {
  try {
    const raw = await AsyncStorage.getItem(PROMPT_HISTORY_KEY);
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
    await AsyncStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(list));
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * All prompts in history, newest first.
 */
export async function listPromptHistory() {
  return sanitiseList(await readList());
}

/**
 * Add a prompt to history. If the same prompt already exists (case-insensitive),
 * it's moved to the top with a new timestamp instead of duplicated.
 */
export async function addPromptToHistory(prompt, negativePrompt = null) {
  const safePrompt = cap(prompt, PROMPT_LIMIT);
  if (!safePrompt) {
    return false;
  }
  const safeNegative = cap(negativePrompt, NEGATIVE_LIMIT) || null;
  const existing = await readList();
  const lowerKey = safePrompt.toLowerCase();

  // Remove any existing entry with the same prompt (case-insensitive)
  const filtered = existing.filter((item) => {
    const safe = sanitiseEntry(item);
    return safe && safe.prompt.toLowerCase() !== lowerKey;
  });

  const entry = {
    id: makeId(),
    prompt: safePrompt,
    negative_prompt: safeNegative,
    timestamp: new Date().toISOString(),
  };

  const next = sanitiseList([entry, ...filtered]);
  return writeList(next);
}

/**
 * Delete one prompt by id. Returns true when something was removed.
 */
export async function deletePromptFromHistory(id) {
  const wanted = clean(id);
  const current = await readList();
  const next = current.filter((item) => {
    const safe = sanitiseEntry(item);
    return safe && safe.id !== wanted;
  });
  if (next.length === current.length) {
    return false;
  }
  return writeList(next);
}

/**
 * Clear all prompts from history. Returns true on success.
 */
export async function clearPromptHistory() {
  try {
    await AsyncStorage.removeItem(PROMPT_HISTORY_KEY);
    return true;
  } catch (error) {
    return false;
  }
}

export default {
  PROMPT_HISTORY_KEY,
  PROMPT_HISTORY_LIMIT,
  listPromptHistory,
  addPromptToHistory,
  deletePromptFromHistory,
  clearPromptHistory,
};
