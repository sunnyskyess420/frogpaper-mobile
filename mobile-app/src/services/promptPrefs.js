// The two prompt-quality switches from the desktop's Advanced settings:
//   - smart negatives (Generate screen): scan the prompt for trigger words
//     and append the negative terms that commonly wreck that kind of image;
//   - keep subject literal (Build screen): the typed subject reaches the
//     prompt verbatim instead of the richer alias phrase.
//
// Both are plain booleans under their own AsyncStorage keys, loaded once per
// screen mount like the engine preference. Unreadable storage reads as the
// mobile defaults: smart negatives ON (the desktop checkbox defaults on),
// subject literal OFF - the Build screen has always enriched subjects through
// bank aliases, so literal mode is the opt-in, not the default.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SMART_NEGATIVES_KEY = '@frogpaper/smartNegatives';
export const SUBJECT_LITERAL_KEY = '@frogpaper/subjectLiteral';
export const CHRISTMAS_PACK_KEY = '@frogpaper/christmasPack';

async function loadBool(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw === '1') {
      return true;
    }
    if (raw === '0') {
      return false;
    }
    return fallback;
  } catch (err) {
    return fallback;
  }
}

async function saveBool(key, value) {
  try {
    await AsyncStorage.setItem(key, value ? '1' : '0');
  } catch (err) {
    // best-effort - the toggle already flipped on screen
  }
}

export function loadSmartNegatives() {
  return loadBool(SMART_NEGATIVES_KEY, true);
}

export function saveSmartNegatives(value) {
  return saveBool(SMART_NEGATIVES_KEY, !!value);
}

export function loadSubjectLiteral() {
  return loadBool(SUBJECT_LITERAL_KEY, false);
}

export function saveSubjectLiteral(value) {
  return saveBool(SUBJECT_LITERAL_KEY, !!value);
}

export function loadChristmasPack() {
  return loadBool(CHRISTMAS_PACK_KEY, false);
}

export function saveChristmasPack(value) {
  return saveBool(CHRISTMAS_PACK_KEY, !!value);
}

// Generate-screen "More options" persistence: the size preset and the Avoid
// text (including whatever the quick-negative chips appended) are remembered
// so the next generation starts from the last-used settings. They only change
// when the user changes them.
export const GENERATE_PRESET_KEY = '@frogpaper/generatePresetId';
export const GENERATE_NEGATIVE_KEY = '@frogpaper/generateNegative';

export async function loadGeneratePrefs() {
  try {
    const [presetId, negative] = await Promise.all([
      AsyncStorage.getItem(GENERATE_PRESET_KEY),
      AsyncStorage.getItem(GENERATE_NEGATIVE_KEY),
    ]);
    return { presetId, negative };
  } catch (err) {
    return { presetId: null, negative: null };
  }
}

export async function saveGeneratePrefs({ presetId, negative } = {}) {
  try {
    if (presetId) {
      await AsyncStorage.setItem(GENERATE_PRESET_KEY, presetId);
    }
    if (typeof negative === 'string') {
      await AsyncStorage.setItem(GENERATE_NEGATIVE_KEY, negative);
    }
  } catch (err) {
    // best-effort - the settings already applied on screen
  }
}
