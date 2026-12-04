// Recipe import/export - the portable JSON shape shared with the desktop app.
//
// The desktop's template_system.py imports a single recipe object with
// "recipe_type"/"template_text"/"variables"/"negative_prompt" keys, and its
// recipes.json wraps a list of those under "recipes". This module speaks both:
// exports always write the single-object shape (one file = one recipe), and
// the parser accepts that shape, the wrapped list, and the older "template"
// spelling so files from either app - or hand-edited ones - still land.
//
// Everything here is pure: no storage, no filesystem, no network. The screen
// owns picking/reading/writing the file; recipeStore owns persisting what
// parseRecipeFile returns.

export const RECIPE_FILE_TAG = 'frogpaper-mobile';
// A whole recipes.json dump could carry hundreds of entries; importing is
// capped so a stray file cannot flood the recipe list.
export const MAX_IMPORT_RECIPES = 20;

const NAME_LIMIT = 60;
const DESCRIPTION_LIMIT = 120;
const TEMPLATE_LIMIT = 2000;
const NEGATIVE_LIMIT = 2000;
const MAX_SLOTS = 12;
const MAX_OPTIONS_PER_SLOT = 60;
const OPTION_LIMIT = 120;

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function shorten(value, limit) {
  const text = clean(value);
  return text.length > limit ? `${text.slice(0, limit - 1)}\u2026` : text;
}

// variables: { slot: ["a", "b"] } -> the same shape with blanks, repeats and
// non-strings dropped, capped so a hostile file cannot build a giant picker.
// Anything that is not a plain object degrades to {} rather than failing the
// whole recipe - the template still works, just without suggestions.
export function sanitizeVariables(variables) {
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) {
    return {};
  }
  const cleanMap = {};
  for (const [rawKey, rawOptions] of Object.entries(variables)) {
    const key = clean(rawKey).slice(0, 40);
    if (!key || !Array.isArray(rawOptions)) {
      continue;
    }
    const options = [];
    const seen = new Set();
    for (const option of rawOptions) {
      const text = shorten(option, OPTION_LIMIT);
      const id = text.toLowerCase();
      if (!text || seen.has(id)) {
        continue;
      }
      seen.add(id);
      options.push(text);
      if (options.length >= MAX_OPTIONS_PER_SLOT) {
        break;
      }
    }
    if (options.length > 0) {
      cleanMap[key] = options;
    }
    if (Object.keys(cleanMap).length >= MAX_SLOTS) {
      break;
    }
  }
  return cleanMap;
}

// The first template-ish field present, in desktop-then-phone order.
function templateOf(data) {
  return clean(data.template_text) || clean(data.template) || clean(data.prompt);
}

function negativeOf(data) {
  return clean(data.negative_prompt) || clean(data.negative) || clean(data.avoid);
}

// One parsed entry -> the shape recipeStore/recipeComposer understand, or null
// when it cannot work on the phone at all (no name or no template).
function normaliseEntry(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const name = shorten(data.name, NAME_LIMIT);
  const template = shorten(templateOf(data), TEMPLATE_LIMIT);
  if (!name || !template) {
    return null;
  }
  return {
    name,
    description: shorten(data.description, DESCRIPTION_LIMIT),
    template,
    variables: sanitizeVariables(data.variables),
    negative: shorten(negativeOf(data), NEGATIVE_LIMIT),
  };
}

// A composer recipe ({name, description, template, variables, negative}) ->
// the single-object JSON the desktop's import_recipe() reads. Extra keys are
// ignored there; they only document where the file came from.
export function recipeToJson(recipe) {
  const source = recipe && typeof recipe === 'object' ? recipe : {};
  return {
    name: clean(source.name).slice(0, NAME_LIMIT),
    description: clean(source.description).slice(0, DESCRIPTION_LIMIT),
    recipe_type: 'template',
    template_text: clean(source.template || source.prompt).slice(0, TEMPLATE_LIMIT),
    variables: sanitizeVariables(source.variables),
    negative_prompt: clean(source.negative || source.negative_prompt).slice(0, NEGATIVE_LIMIT),
    exported_from: RECIPE_FILE_TAG,
    exported_at: new Date().toISOString(),
  };
}

// Parse file text into importable recipes.
// Returns { ok:true, recipes:[...] } or { ok:false, reason, message }.
// Accepts: a single recipe object, {"recipes":[...]}, or our own export.
export function parseRecipeFile(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, reason: 'empty', message: 'That file is empty.' };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      reason: 'not-json',
      message: 'That file is not JSON - pick the .json recipe file the desktop app exported.',
    };
  }
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'shape', message: 'That file does not look like a recipe.' };
  }

  const entries = Array.isArray(data.recipes)
    ? data.recipes
    : Array.isArray(data)
      ? data
      : [data];

  const recipes = [];
  for (const entry of entries.slice(0, MAX_IMPORT_RECIPES)) {
    const normalised = normaliseEntry(entry);
    if (normalised) {
      recipes.push(normalised);
    }
  }

  if (recipes.length === 0) {
    const first = entries[0];
    if (first && typeof first === 'object' && !clean(first.name)) {
      return { ok: false, reason: 'name', message: 'That recipe has no name.' };
    }
    if (first && typeof first === 'object' && !templateOf(first)) {
      return {
        ok: false,
        reason: 'template',
        message: 'That recipe has no template text - only template recipes can be imported.',
      };
    }
    return { ok: false, reason: 'shape', message: 'No usable recipe found in that file.' };
  }
  return { ok: true, recipes };
}
