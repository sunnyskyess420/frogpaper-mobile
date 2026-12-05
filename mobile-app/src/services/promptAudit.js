// Prompt check - port of the desktop's prompt_validator.py pure logic.
//
// Two jobs, both pure so scripts/check-promptaudit.js can prove them:
//   1. auditSelection(): report which Build rows actually made it into the
//      composed prompt (tolerant matching - the strengthened phrase counts as
//      a match for the raw value, exactly like the desktop audit);
//   2. strengthenPrompt(): swap weak colour/mood clauses for the desktop's
//      strengthened phrasing ("pink tones" -> "pink-dominant palette with
//      soft pink hues", "cozy mood" -> "warm, intimate, cozy").
//
// The lookup tables live in src/data/promptStrengthening.json, extracted
// verbatim from the desktop module - same convention as promptModes.json.
import DATA from '../data/promptStrengthening.json';

const COLOR_STRENGTHENING = DATA.colorStrengthening || {};
const COLOR_FAMILIES = new Set(DATA.colorFamilies || []);
const LIGHTING_QUALIFIERS = new Set(DATA.lightingQualifierWords || []);
const COLOR_SUFFIX_TOKENS = new Set(DATA.colorSuffixTokens || []);
const MOOD_STRENGTHENING = DATA.moodStrengthening || {};

// Local to strengthen_color() on the desktop (they were function locals, so
// they are inlined here): modifiers that may prepend a palette phrase, and
// the antonym pairs that must never coexist in one phrase.
const PREPEND_MODIFIERS = new Set([
  'dark', 'light', 'deep', 'rich', 'warm', 'cool', 'pale',
  'bright', 'vivid', 'bold', 'soft', 'muted', 'dusty',
]);
const ANTONYMS = {
  muted: ['vivid', 'vibrant', 'bright', 'electric', 'bold', 'rich', 'deep'],
  faded: ['vivid', 'vibrant', 'bright', 'electric', 'bold', 'rich'],
  dusty: ['vivid', 'vibrant', 'bright', 'electric'],
  soft: ['vivid', 'vibrant', 'bright', 'electric', 'bold'],
  pale: ['vivid', 'vibrant', 'bright', 'bold', 'deep', 'rich'],
  vivid: ['muted', 'faded', 'dusty', 'soft', 'pale'],
  vibrant: ['muted', 'faded', 'dusty', 'soft', 'pale'],
  bright: ['muted', 'faded', 'dusty', 'dark', 'deep'],
  electric: ['muted', 'faded', 'dusty', 'soft'],
  bold: ['muted', 'soft', 'pale', 'faded'],
  dark: ['bright', 'light', 'airy'],
  deep: ['bright', 'light', 'airy', 'pale'],
  light: ['dark', 'deep', 'obsidian'],
  warm: ['cool'],
  cool: ['warm'],
};

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// normalize_text(): lower-case, hyphens/underscores to spaces, drop remaining
// punctuation, collapse whitespace.
export function normalizeText(text) {
  if (!text) {
    return '';
  }
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// _dedup_color_phrase(): collapse adjacent duplicates and repeated suffix
// tokens ("tones tones", "palette palette") in a colour phrase.
function dedupColorPhrase(phrase) {
  if (!phrase) {
    return phrase;
  }
  const seenSuffixes = new Set();
  const out = [];
  String(phrase)
    .split(' ')
    .forEach((word) => {
      const bare = word.replace(/,+$/, '');
      if (COLOR_SUFFIX_TOKENS.has(bare.toLowerCase())) {
        if (seenSuffixes.has(bare.toLowerCase())) {
          return;
        }
        seenSuffixes.add(bare.toLowerCase());
      }
      if (out.length > 0 && out[out.length - 1].toLowerCase() === word.toLowerCase()) {
        return;
      }
      out.push(word);
    });
  return out.join(' ');
}

// Word tokens on non-alphanumeric boundaries - the JS equivalent of the
// desktop's whole-word regex ((?<![a-z])key(?![a-z])) for alpha keys.
function wordsOf(text) {
  return normalizeText(text).split(' ').filter(Boolean);
}

// strengthen_color(): turn a colour pick into phrasing that actually reaches
// the image. Family keys always beat pure modifiers; among equals, longer wins.
export function strengthenColor(color) {
  if (!color) {
    return color;
  }
  const colorLower = clean(color).toLowerCase();

  // Already a complete palette phrase - just dedupe its tokens.
  if (colorLower.includes('palette') || colorLower.includes('tones')) {
    return dedupColorPhrase(color);
  }

  if (Object.prototype.hasOwnProperty.call(COLOR_STRENGTHENING, colorLower)) {
    return dedupColorPhrase(COLOR_STRENGTHENING[colorLower]);
  }

  // Partial match over single-word keys only (multi-word keys are phrases
  // themselves and would produce accidental hits).
  const inputWords = wordsOf(colorLower);
  let bestBase = null;
  let bestIsFamily = false;
  Object.keys(COLOR_STRENGTHENING).forEach((base) => {
    if (base.includes(' ')) {
      return;
    }
    if (!inputWords.includes(base)) {
      return;
    }
    const isFamily = COLOR_FAMILIES.has(base);
    if (
      (isFamily && !bestIsFamily) ||
      (isFamily === bestIsFamily && (!bestBase || base.length > bestBase.length))
    ) {
      bestBase = base;
      bestIsFamily = isFamily;
    }
  });

  if (bestBase !== null) {
    let strengthened = COLOR_STRENGTHENING[bestBase];
    const baseWords = new Set(bestBase.split(' '));
    let modifiers = inputWords.filter(
      (w) => !baseWords.has(w) && !LIGHTING_QUALIFIERS.has(w)
    );
    if (modifiers.length > 0) {
      const strengthenedWords = new Set(wordsOf(strengthened));
      modifiers = modifiers.filter((m) => !strengthenedWords.has(m));
    }
    if (modifiers.length > 0) {
      const modStr = modifiers.join(' ');
      const allPrepend = modifiers.every((m) => PREPEND_MODIFIERS.has(m));
      if (COLOR_FAMILIES.has(bestBase) || allPrepend) {
        // Prepend the modifiers, first stripping any antonyms they contradict
        // from the phrase (never "muted vivid" or "dark bright").
        let cleanedWords = strengthened.split(' ');
        modifiers.forEach((modifier) => {
          const antonyms = ANTONYMS[modifier] || [];
          if (antonyms.length > 0) {
            cleanedWords = cleanedWords.filter(
              (w) => !antonyms.includes(w.toLowerCase().replace(/,+$/, ''))
            );
          }
        });
        return dedupColorPhrase(`${modStr} ${cleanedWords.join(' ')}`);
      }
      // Non-intensity modifier: insert before the trailing suffix token.
      const sWords = strengthened.split(' ');
      if (sWords.length > 0 && COLOR_SUFFIX_TOKENS.has(sWords[sWords.length - 1].toLowerCase())) {
        const inserted =
          sWords.slice(0, -1).join(' ') + ' ' + modStr + ' ' + sWords[sWords.length - 1];
        return dedupColorPhrase(inserted);
      }
      return dedupColorPhrase(`${strengthened} ${modStr}`);
    }
    return dedupColorPhrase(strengthened);
  }

  // No match - anchor the phrase so it still reads as a palette.
  return dedupColorPhrase(`${color} palette`);
}

// strengthen_mood(): mood phrasing for a dedicated mood/atmosphere clause.
export function strengthenMood(mood) {
  if (!mood) {
    return mood;
  }
  const moodLower = clean(mood).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MOOD_STRENGTHENING, moodLower)) {
    return MOOD_STRENGTHENING[moodLower];
  }
  const hit = Object.keys(MOOD_STRENGTHENING).find((base) => moodLower.includes(base));
  return hit ? MOOD_STRENGTHENING[hit] : mood;
}

// _candidate_phrases() + phrase_matches_prompt(): tolerant presence check -
// the raw value, its normalized form, the strengthened phrase and every
// significant word of it all count as "in the prompt".
function candidatePhrases(raw, mapping) {
  if (!raw) {
    return [];
  }
  const candidates = [normalizeText(raw)];
  const normRaw = normalizeText(raw);
  const hit = Object.keys(mapping).find((key) => {
    const normKey = normalizeText(key);
    return normKey && normRaw.includes(normKey);
  });
  if (hit !== undefined) {
    const normStrengthened = normalizeText(mapping[hit]);
    candidates.push(normStrengthened);
    normStrengthened.split(' ').forEach((w) => {
      if (w.length > 3) {
        candidates.push(w);
      }
    });
  }
  return candidates;
}

export function phraseMatchesPrompt(raw, mapping, finalPrompt) {
  if (!raw || !finalPrompt) {
    return false;
  }
  const normPrompt = normalizeText(finalPrompt);
  return candidatePhrases(raw, mapping).some((c) => c && normPrompt.includes(c));
}

// The rows the audit covers, in Build order. `kind` picks the matcher:
// 'phrase' rows (colour, mood) also accept their strengthened wording.
export const AUDIT_FIELDS = [
  { key: 'subject', label: 'Subject', kind: 'plain' },
  { key: 'setting', label: 'Setting', kind: 'plain' },
  { key: 'style', label: 'Style', kind: 'plain' },
  { key: 'lighting', label: 'Lighting', kind: 'plain' },
  { key: 'color', label: 'Colour', kind: 'color' },
  { key: 'mood', label: 'Mood', kind: 'mood' },
  { key: 'atmosphere', label: 'Atmosphere', kind: 'plain' },
  { key: 'mode', label: 'Mode', kind: 'mode' },
];

// audit_prompt_variables() adapted to the Build rows: for every field the
// owner set, report whether it landed in the prompt. Mode is special - its
// label never appears verbatim (it colours the sentence through mode data),
// so a non-empty mode counts as applied, same as the desktop audit.
export function auditSelection(selection = {}, prompt = '') {
  const normPrompt = normalizeText(prompt);
  const rows = {};
  AUDIT_FIELDS.forEach(({ key, label, kind }) => {
    const value = clean(selection[key]);
    const present = !!value;
    let inPrompt = false;
    if (present && prompt) {
      if (kind === 'color') {
        inPrompt = phraseMatchesPrompt(value, COLOR_STRENGTHENING, prompt);
      } else if (kind === 'mood') {
        inPrompt = phraseMatchesPrompt(value, MOOD_STRENGTHENING, prompt);
      } else if (kind === 'mode') {
        inPrompt = true; // mode data is always applied via composeSelection
      } else {
        const needle = normalizeText(value);
        inPrompt = !!needle && normPrompt.includes(needle);
      }
    }
    rows[key] = {
      key,
      label,
      value,
      present,
      inPrompt,
      warning:
        present && !inPrompt ? `${label} "${value}" not found in the prompt` : null,
    };
  });
  return rows;
}

// Replace the first case-insensitive occurrence of `clause` in `prompt`.
// The composer only capitalises the sentence start, so a lone colour/mood
// pick can appear capitalised - match it either way.
function replaceClause(prompt, clause, replacement) {
  const index = prompt.toLowerCase().indexOf(clause.toLowerCase());
  if (index === -1) {
    return prompt;
  }
  return prompt.slice(0, index) + replacement + prompt.slice(index + clause.length);
}

// Build the strengthened prompt: the "<colour> tones" and "<mood> mood"
// clauses the composer emits are swapped for the desktop's strengthened
// phrasing. Everything else is untouched, so the result differs from the
// composed prompt only where a suggestion applied.
export function strengthenPrompt(prompt, selection = {}) {
  let out = String(prompt || '');
  const color = clean(selection.color);
  const mood = clean(selection.mood);
  if (color && out.toLowerCase().includes(`${color.toLowerCase()} tones`)) {
    out = replaceClause(out, `${color} tones`, strengthenColor(color));
  }
  if (mood && strengthenMood(mood) !== mood && out.toLowerCase().includes(`${mood.toLowerCase()} mood`)) {
    out = replaceClause(out, `${mood} mood`, strengthenMood(mood));
  }
  return out;
}

// What the Prompt check sheet offers: per-field audit rows plus the two
// strengthen suggestions (before -> after) when they would change anything.
export function promptCheck(selection = {}, prompt = '') {
  const rows = auditSelection(selection, prompt);
  const color = clean(selection.color);
  const mood = clean(selection.mood);
  const lower = String(prompt || '').toLowerCase();
  // A suggestion only exists when its clause is actually in the prompt -
  // otherwise "apply" would silently do nothing.
  const colorApplies = !!(color && lower.includes(`${color.toLowerCase()} tones`));
  // An unmapped mood strengthens to itself - offering "X mood -> X" would just
  // be noise, so the suggestion requires a real rewrite.
  const moodTo = mood ? strengthenMood(mood) : '';
  const moodApplies = !!(mood && moodTo !== mood && lower.includes(`${mood.toLowerCase()} mood`));
  const strengthened = strengthenPrompt(prompt, selection);
  return {
    rows: AUDIT_FIELDS.map(({ key }) => rows[key]),
    suggestions: {
      color: colorApplies ? { from: `${color} tones`, to: strengthenColor(color) } : null,
      mood: moodApplies ? { from: `${mood} mood`, to: moodTo } : null,
    },
    strengthenedPrompt: strengthened !== prompt ? strengthened : null,
    warnings: Object.values(rows)
      .map((row) => row.warning)
      .filter(Boolean),
  };
}

export default {
  normalizeText,
  strengthenColor,
  strengthenMood,
  phraseMatchesPrompt,
  auditSelection,
  strengthenPrompt,
  promptCheck,
  AUDIT_FIELDS,
};
