// Smart negatives - ported from the desktop's negative_manager.py.
//
// The desktop scans the final prompt for trigger words ("space", "forest",
// "night", ...) and appends the negative terms that commonly wreck that kind
// of image (a space scene gets "land, ground, earth, terrain" avoided, a
// forest gets "desert, urban, city" avoided). The keyword -> terms map lives
// in src/data/negativePresets.json under `smartKeywords`, copied verbatim
// from the desktop's negative_presets.json.
//
// Matching is whole-word, case-insensitive - the same rule the desktop uses
// (\b keyword \b against the lowercased prompt).
import NEGATIVE_PRESETS from '../data/negativePresets.json';

const SMART_KEYWORDS =
  NEGATIVE_PRESETS && NEGATIVE_PRESETS.smartKeywords && typeof NEGATIVE_PRESETS.smartKeywords === 'object'
    ? NEGATIVE_PRESETS.smartKeywords
    : {};

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The negative terms triggered by words in the prompt, deduped in map order -
// mirrors extract_smart_negatives() on the desktop.
export function smartNegativeTerms(promptText) {
  const prompt = String(promptText || '').toLowerCase();
  if (!prompt.trim()) {
    return [];
  }
  const found = [];
  const seen = new Set();
  Object.keys(SMART_KEYWORDS).forEach((keyword) => {
    const pattern = new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i');
    if (!pattern.test(prompt)) {
      return;
    }
    const terms = SMART_KEYWORDS[keyword];
    if (!Array.isArray(terms)) {
      return;
    }
    terms.forEach((term) => {
      const clean = String(term || '').trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        found.push(clean);
      }
    });
  });
  return found;
}

// Splits a comma-separated negative list into trimmed, non-empty terms.
export function splitNegativeTerms(text) {
  return String(text || '')
    .split(',')
    .map((term) => term.trim())
    .filter(Boolean);
}

// The backend rejects negative prompts over 2000 characters
// (MAX_NEGATIVE_PROMPT_LENGTH in backend/services/image_generation.py). A
// prompt that trips most of the 19 triggers can append ~80 terms, so the merge
// stops adding smart terms once the combined list would exceed the limit -
// the owner's own Avoid text always wins the budget.
export const MAX_NEGATIVE_LENGTH = 2000;

// Merge the smart terms into whatever the Avoid field already holds, keeping
// the owner's terms first and never duplicating (case-insensitive) - the same
// combine-and-dedupe the desktop's build_final_negative_prompt performs.
export function mergeSmartNegatives(negativeText, promptText) {
  const smart = smartNegativeTerms(promptText);
  if (smart.length === 0) {
    return { text: String(negativeText || '').trim(), added: [] };
  }
  const existing = splitNegativeTerms(negativeText);
  const seen = new Set(existing.map((term) => term.toLowerCase()));
  const added = [];
  smart.forEach((term) => {
    const key = term.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      added.push(term);
    }
  });
  // Drop trailing smart terms until the joined list fits the backend limit.
  // If the owner's own text already exceeds it, leave it untouched - that is
  // their prompt to fix, and the backend's error says so plainly.
  while (added.length > 0) {
    const candidate = existing.concat(added).join(', ');
    if (candidate.length <= MAX_NEGATIVE_LENGTH) {
      break;
    }
    added.pop();
  }
  return { text: existing.concat(added).join(', '), added };
}

export default {
  smartNegativeTerms,
  splitNegativeTerms,
  mergeSmartNegatives,
};
