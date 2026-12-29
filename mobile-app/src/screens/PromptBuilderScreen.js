// Build - assemble a prompt from tap-to-choose lists and hand it to Generate.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MODES } from '../data/promptOptions';
import { composeSelection, randomCombo } from '../services/promptComposer';
import {
  ATMOSPHERE_OPTIONS,
  COLOR_OPTIONS,
  LIGHTING_OPTIONS,
  MOOD_OPTIONS,
  SETTING_OPTIONS,
  STYLE_OPTIONS,
  SUBJECT_OPTIONS,
  expandSubject,
} from '../services/keywordBank';
import {
  recipeIsUsable,
  renderRecipe,
  recipeSlots,
  rollRecipe,
  slotLabel,
} from '../services/recipeComposer';
import RECIPES from '../data/recipes.json';
import {
  deleteUserRecipe,
  importUserRecipe,
  listComposerRecipes,
  listFavouriteRecipes,
  saveUserRecipe,
  toggleFavouriteRecipe,
} from '../services/recipeStore';
import {
  parseRecipeFile,
  recipeToJson,
} from '../services/recipeTransfer';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import {
  clearSelection,
  loadRecents,
  loadSelection,
  rememberRecentValue,
  saveRecents,
  saveSelection,
} from '../services/builderMemory';
import {
  isPinned,
  loadPinMap,
  pinnedFor,
  savePinMap,
  togglePin,
} from '../services/pinnedOptions';
import {
  defaultSessionName,
  deleteSession,
  listSessions,
  saveSession,
  sessionBuildSelection,
  sessionHasBuildFields,
  sessionRecipe,
} from '../services/sessionStore';
import SessionSheet from '../components/SessionSheet';
import {
  loadChristmasPack,
  loadSubjectLiteral,
  saveChristmasPack,
  saveSubjectLiteral,
} from '../services/promptPrefs';
import { christmasCombo, filterPackOptions } from '../services/christmasPack';
import { promptCheck } from '../services/promptAudit';
import { colors, layout, radii, spacing, themedStyles, useTheme } from '../theme';

// The eight rows, in the order they read best as a sentence: the four
// everyday rows first, the rest under More options. Every row opens the same
// sheet - the setting row's list is the curated suggestions plus the desktop's
// full settings bank, and its "type your own" field still takes any place the
// lists do not have. Each row carries a one-line hint that shows at the top of
// its sheet.
const ROWS = [
  { key: 'mood', label: 'Mood', options: MOOD_OPTIONS,
    hint: 'The feeling of the picture - cozy, peaceful, mysterious...' },
  { key: 'subject', label: 'Subject', options: SUBJECT_OPTIONS,
    hint: 'What the picture is of - a frog, a castle, a fox...' },
  { key: 'lighting', label: 'Lighting', options: LIGHTING_OPTIONS,
    hint: 'How the scene is lit - soft morning light, golden hour, moonlight...' },
  { key: 'setting', label: 'Setting', options: SETTING_OPTIONS,
    hint: 'Where the scene takes place - a forest, a city street, a beach...' },
  { key: 'mode', label: 'Mode', options: MODES,
    hint: 'A ready-made recipe that shapes the whole prompt, like Minimalist or Cinematic.' },
  { key: 'style', label: 'Style', options: STYLE_OPTIONS,
    hint: 'The art style - watercolour, oil painting, anime...' },
  { key: 'color', label: 'Colour', options: COLOR_OPTIONS,
    hint: 'The colour palette the picture uses.' },
  { key: 'atmosphere', label: 'Atmosphere', options: ATMOSPHERE_OPTIONS,
    hint: 'The air of the scene - foggy, starry, rainy...' },
];

// Same split as the desktop sidebar: the four everyday rows stay up front
// (Mood, Subject, Lighting, Setting) and the rest sit under More options.
const MAIN_ROWS = ROWS.filter((row) => ['mood', 'subject', 'lighting', 'setting'].includes(row.key));
const MORE_ROWS = ROWS.filter((row) => !MAIN_ROWS.includes(row));

// Row key -> its bank list, for the Christmas pack's Randomise draw.
const ROW_OPTIONS = Object.fromEntries(
  ROWS.filter((row) => row.options).map((row) => [row.key, row.options]),
);

// Long lists get a filter field above them; short ones (a mode's ten names, a
// recipe's five) do not need one.
const FILTER_THRESHOLD = 12;
// How long "Undo" stays offered after Clear all.
const UNDO_MS = 6000;

const EMPTY_SELECTION = {
  mode: '',
  subject: '',
  setting: '',
  style: '',
  lighting: '',
  color: '',
  mood: '',
  atmosphere: '',
};

// Names are how recipes are remembered, so compare them the way a person
// would - ignoring case and stray spaces.
function sameName(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

// A short, readable default name: the first few words of the prompt on screen.
function defaultRecipeName(prompt) {
  const text = String(prompt || '').trim();
  if (!text) {
    return '';
  }
  const words = text.split(/\s+/).slice(0, 5).join(' ');
  return words.length > 40 ? `${words.slice(0, 39)}\u2026` : words;
}

export default function PromptBuilderScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  // Which picker sheet is open: { kind: 'row' | 'slot', key } or null.
  const [sheet, setSheet] = useState(null);

  // The sheet's "type your own" field - every row (and recipe slot) accepts a
  // typed value that is not in its list, like the desktop's editable dropdowns.
  const [customText, setCustomText] = useState('');
  // The filter field above a long option list.
  const [query, setQuery] = useState('');
  // The last few values picked per row (and per recipe slot), from storage.
  const [recents, setRecents] = useState({});
  // Starred options per row, from storage - they head the sheet's list.
  const [pins, setPins] = useState({});
  // A Clear all can be taken back for a few seconds.
  const [undo, setUndo] = useState(null); // { selection, recipeValues } | null
  // The saved selection has to land before this screen starts writing its own.
  const hydrated = useRef(false);
  // Kept in a ref as well, so leaving the screen can flush the newest value
  // even while the debounce is still waiting.
  const latestSelection = useRef(EMPTY_SELECTION);
  // Recipe mode. null means the normal seven rows; picking a recipe swaps the
  // rows and the preview for that recipe's slots and template. The normal
  // selection is left untouched, so leaving recipe mode restores it instead of
  // mixing the two vocabularies.
  // Tracked by name rather than position, so starring something (which
  // re-sorts the list) can never change which recipe is being previewed.
  const [recipeName, setRecipeName] = useState(null);
  const [recipeValues, setRecipeValues] = useState({});
  const [recipeListOpen, setRecipeListOpen] = useState(false);

  // The owner's own recipes and their stars live on this phone only.
  const [userRecipes, setUserRecipes] = useState([]);
  const [favourites, setFavourites] = useState([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [saveNote, setSaveNote] = useState('');

  // Named sessions: whole setups (rows + recipe + the composed prompt) saved
  // on this phone, listed in the Sessions sheet.
  const [sessions, setSessions] = useState([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);

  // Keep subject literal (desktop's subject_lock): on, the Subject row's text
  // reaches the prompt exactly as picked; off (default - the behaviour this
  // screen has always had), bank aliases expand it ("tree frog" -> "detailed
  // tree frog on branch"). Persisted.
  const [subjectLiteral, setSubjectLiteral] = useState(false);
  const [xmasPack, setXmasPack] = useState(false);
  // Desktop-style "More options": Mode, Style, Colour and Atmosphere start
  // tucked away so the first screen is four rows instead of eight.
  const [moreOpen, setMoreOpen] = useState(false);

  // Prompt check sheet + a strengthened-prompt override. The override is what
  // "Use this prompt" sends instead of the composed text; Reset clears it.
  const [checkOpen, setCheckOpen] = useState(false);
  const [promptOverride, setPromptOverride] = useState(null);
  // Height of the pinned "Use this prompt" bar, reserved as scroll padding.
  const [barHeight, setBarHeight] = useState(0);

  const refreshRecipeStore = useCallback(async () => {
    try {
      const [mine, stars] = await Promise.all([listComposerRecipes(), listFavouriteRecipes()]);
      setUserRecipes(mine);
      setFavourites(stars);
    } catch (error) {
      // The built-in recipe keeps working even if the phone store is unavailable.
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await listSessions());
    } catch (error) {
      // The sheet simply stays empty if the store cannot be read.
    }
  }, []);

  useEffect(() => {
    refreshRecipeStore();
    refreshSessions();
  }, [refreshRecipeStore, refreshSessions]);

  // Reopen on whatever was left half-built last visit. The write-back below
  // waits for this, so the empty first render can never erase the store.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [saved, recentMap, pinMap, literal, pack] = await Promise.all([
        loadSelection(),
        loadRecents(),
        loadPinMap(),
        loadSubjectLiteral(),
        loadChristmasPack(),
      ]);
      if (cancelled) {
        return;
      }
      setRecents(recentMap);
      setPins(pinMap);
      setSubjectLiteral(literal);
      setXmasPack(pack);
      setSelection((current) => ({ ...current, ...saved }));
      hydrated.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Typing a setting should not hit storage on every keystroke.
  useEffect(() => {
    latestSelection.current = selection;
    if (!hydrated.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      saveSelection(selection);
    }, 400);
    return () => clearTimeout(timer);
  }, [selection]);

  // Closing the screen flushes whatever the debounce had not written yet.
  useEffect(() => {
    return () => {
      if (hydrated.current) {
        saveSelection(latestSelection.current);
      }
    };
  }, []);

  // The undo offer expires on its own; a second Clear all restarts it.
  useEffect(() => {
    if (!undo) {
      return undefined;
    }
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  // Built-in recipes first, then the owner's own.
  const allRecipes = [...RECIPES.map((item) => ({ ...item })), ...userRecipes];
  const recipe = recipeName
    ? allRecipes.find((item) => sameName(item.name, recipeName)) || null
    : null;
  // Some subjects have a richer phrase behind them, so "tree frog" reaches the
  // prompt as "detailed tree frog on branch". The row still shows the short name.
  // The subject exactly as the composer sees it - alias-expanded unless Keep
  // subject literal is on. The audit checks THIS, not the raw row value, so a
  // legitimately expanded subject never reads as "missing".
  const effectiveSubject = subjectLiteral
    ? selection.subject
    : expandSubject(selection.subject) || selection.subject;
  const composed = composeSelection({
    ...selection,
    subject: effectiveSubject,
  });
  // The preview comes from exactly one mode, never a blend of both. A recipe
  // only hands Generate Avoid text when it carries a negative of its own. An
  // applied strengthen suggestion overrides the composed text until Reset.
  const preview =
    promptOverride ||
    (recipe ? renderRecipe(recipe, recipeValues) : composed.prompt);
  // The audit always checks the freshly composed prompt (never the override),
  // against the effective selection so an expanded subject is not a false miss.
  const auditResult =
    checkOpen && !recipe
      ? promptCheck({ ...selection, subject: effectiveSubject }, composed.prompt)
      : null;
  const negative = recipe ? String(recipe.negative || '') : composed.negative;

  // Starred recipes float to the top, in the order they were starred. The list
  // holds indexes into allRecipes so the preview stays stable while it re-sorts.
  const displayOrder = (() => {
    const starred = [];
    const rest = [];
    allRecipes.forEach((item, index) => {
      if (favourites.some((name) => sameName(name, item.name))) {
        starred.push(index);
      } else {
        rest.push(index);
      }
    });
    starred.sort(
      (a, b) =>
        favourites.findIndex((name) => sameName(name, allRecipes[a].name)) -
        favourites.findIndex((name) => sameName(name, allRecipes[b].name))
    );
    return [...starred, ...rest];
  })();
  const unsetSlots = recipe
    ? recipeSlots(recipe).filter((slot) => !String(recipeValues[slot] || '').trim())
    : [];
  // How many of the tucked-away rows hold a value - shown beside More options
  // so a pick made in there is never forgotten.
  const moreSetCount = MORE_ROWS.filter((row) => String(selection[row.key] || '').trim()).length;

  const setValue = (key, value) => setSelection((current) => ({ ...current, [key]: value }));
  const setRecipeValue = (key, value) =>
    setRecipeValues((current) => ({ ...current, [key]: value }));

  // Picking a value also files it under "Recent" for that row.
  const remember = (key, value) => {
    const next = rememberRecentValue(recents, key, value);
    setRecents(next);
    saveRecents(next);
  };

  const clearValue = (key) => {
    setValue(key, '');
    setSheet(null);
  };

  const clearRecipeValue = (key) => {
    setRecipeValue(key, '');
    setSheet(null);
  };

  // The one sheet serves the normal rows and the recipe slots alike, so it is
  // described from the open key rather than bound to a row when it opens.
  const activeSheet = (() => {
    if (!sheet) {
      return null;
    }
    if (sheet.kind === 'row') {
      const row = ROWS.find((item) => item.key === sheet.key);
      if (!row || !row.options) {
        return null;
      }
      return {
        title: row.label,
        hint: row.hint,
        options: xmasPack ? filterPackOptions(row.key, row.options) : row.options,
        value: selection[row.key],
        recentKey: `row:${row.key}`,
        pick: (value) => {
          setValue(row.key, value);
          remember(`row:${row.key}`, value);
        },
        clear: () => clearValue(row.key),
      };
    }
    const options = recipe && recipe.variables ? recipe.variables[sheet.key] : null;
    if (!Array.isArray(options)) {
      return null;
    }
    return {
      title: slotLabel(sheet.key),
      options,
      value: recipeValues[sheet.key] || '',
      recentKey: `slot:${sheet.key}`,
      pick: (value) => {
        setRecipeValue(sheet.key, value);
        remember(`slot:${sheet.key}`, value);
      },
      clear: () => clearRecipeValue(sheet.key),
    };
  })();

  // Long lists can be narrowed by typing in the filter field.
  const searchTerm = query.trim().toLowerCase();
  const visibleOptions = activeSheet
    ? activeSheet.options.filter((option) => option.toLowerCase().includes(searchTerm))
    : [];
  const recentValues = activeSheet ? recents[activeSheet.recentKey] || [] : [];

  // Pins belong to the fixed row banks only. A recipe slot's list belongs to
  // that one recipe, so its values would not mean the same thing pinned under
  // another.
  const pinBank = sheet && sheet.kind === 'row' ? sheet.key : null;
  // Stored pins are matched back to the bank's own wording (and dropped when a
  // bank no longer offers the value), keeping pin order.
  const favouriteOptions =
    pinBank && activeSheet
      ? pinnedFor(pins, pinBank)
          .map((pin) =>
            activeSheet.options.find(
              (option) => option.toLowerCase() === pin.toLowerCase()
            )
          )
          .filter(Boolean)
      : [];

  // The star toggles without picking: tapping it must not choose the value or
  // close the sheet, so it never goes through activeSheet.pick.
  const toggleOptionPin = (value) => {
    if (!pinBank) {
      return;
    }
    setPins((current) => {
      const next = togglePin(current, pinBank, value).map;
      savePinMap(next);
      return next;
    });
  };

  // The custom field starts empty; if the row already holds a value that is not
  // in its list (something typed earlier), it starts as that value so it can be
  // edited in place.
  useEffect(() => {
    setQuery('');
    if (!sheet) {
      setCustomText('');
      return;
    }
    const current = sheet.kind === 'row' ? selection[sheet.key] : recipeValues[sheet.key] || '';
    const options =
      sheet.kind === 'row'
        ? (ROWS.find((item) => item.key === sheet.key) || {}).options
        : recipe && recipe.variables
        ? recipe.variables[sheet.key]
        : null;
    const isCustom =
      Boolean(current) && Array.isArray(options) && !options.includes(current);
    setCustomText(isCustom ? current : '');
  }, [sheet]);

  const submitCustom = () => {
    const value = customText.trim();
    if (!value || !activeSheet) {
      return;
    }
    activeSheet.pick(value);
    setSheet(null);
  };

  const randomise = () =>
    setSelection(xmasPack ? christmasCombo(ROW_OPTIONS) : randomCombo());
  const rollAll = () => setRecipeValues(rollRecipe(recipe));

  const clearAll = () => {
    setUndo({ selection, recipeValues });
    setSelection(EMPTY_SELECTION);
    setRecipeValues({});
    setSheet(null);
    clearSelection();
  };

  const restoreCleared = () => {
    if (!undo) {
      return;
    }
    setSelection(undo.selection);
    setRecipeValues(undo.recipeValues);
    setUndo(null);
  };

  const chooseRecipe = (name) => {
    setRecipeName(name);
    setRecipeValues({});
    setSheet(null);
    setRecipeListOpen(false);
  };

  const useNormalBuilder = () => {
    setRecipeName(null);
    setRecipeValues({});
    setSheet(null);
    setRecipeListOpen(false);
  };

  // Export writes the desktop-compatible single-recipe JSON and hands it to
  // the share sheet; where sharing is unavailable (web) the JSON lands on the
  // clipboard instead so nothing is lost.
  const exportRecipe = async (item) => {
    const payload = JSON.stringify(recipeToJson(item), null, 2);
    const slug = String(item.name || 'recipe')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'recipe';
    try {
      if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) {
        await Clipboard.setStringAsync(payload);
        Alert.alert('Recipe copied', 'Sharing is not available here, so the recipe JSON was copied to the clipboard.');
        return;
      }
      const uri = `${FileSystem.cacheDirectory}frogpaper-recipe-${slug}.json`;
      await FileSystem.writeAsStringAsync(uri, payload);
      await Sharing.shareAsync(uri, {
        mimeType: 'application/json',
        dialogTitle: `Export ${item.name}`,
      });
    } catch (err) {
      Alert.alert('Could not export', (err && err.message) || 'The recipe file could not be written.');
    }
  };

  // Import reads a .json recipe file (single recipe or a {"recipes":[...]}
  // dump), validates it through recipeTransfer, and stores each usable entry
  // with its slots intact.
  const importRecipeFile = async () => {
    let text = null;
    if (Platform.OS === 'web') {
      // No document picker on web - a hidden file input does the same job.
      text = await new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json,text/plain';
        input.onchange = async () => {
          const file = input.files && input.files[0];
          if (!file) {
            resolve(null);
            return;
          }
          try {
            resolve(await file.text());
          } catch (err) {
            resolve(null);
          }
        };
        input.addEventListener('cancel', () => resolve(null));
        input.click();
      });
      if (text === null) {
        return; // dismissed, or the file would not read
      }
    } else {
      let picked;
      try {
        picked = await DocumentPicker.getDocumentAsync({
          type: ['application/json', 'text/plain', '*/*'],
          copyToCacheDirectory: true,
        });
      } catch (err) {
        return; // the picker was dismissed or failed - nothing to report
      }
      const asset = picked && !picked.canceled ? picked.assets && picked.assets[0] : null;
      if (!asset || !asset.uri) {
        return;
      }
      try {
        text = await FileSystem.readAsStringAsync(asset.uri);
      } catch (err) {
        Alert.alert('Could not read file', 'The recipe file could not be opened.');
        return;
      }
    }
    const parsed = parseRecipeFile(text);
    if (!parsed.ok) {
      Alert.alert('Could not import recipe', parsed.message);
      return;
    }
    let imported = 0;
    for (const recipe of parsed.recipes) {
      const result = await importUserRecipe(recipe);
      if (result.ok) {
        imported += 1;
      }
    }
    await refreshRecipeStore();
    Alert.alert(
      imported > 0 ? 'Recipe imported' : 'Nothing imported',
      imported > 0
        ? `${imported} recipe${imported === 1 ? '' : 's'} added - find ${imported === 1 ? 'it' : 'them'} under "Yours" in this list.`
        : 'None of the recipes in that file could be used.'
    );
  };

  const starRecipe = async (name) => {
    const next = await toggleFavouriteRecipe(name);
    setFavourites(next);
  };

  const startSaveRecipe = () => {
    if (recipe) {
      Alert.alert(
        'You are previewing a recipe',
        'Switch back to the normal builder first, then save what you have chosen.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Switch',
            onPress: () => {
              useNormalBuilder();
              setRecipeListOpen(true);
              setSaveName(defaultRecipeName(composed.prompt));
              setSaveDescription('');
              setSaveNote('');
              setSaveOpen(true);
            },
          },
        ]
      );
      return;
    }
    setSaveName(defaultRecipeName(composed.prompt));
    setSaveDescription(selection.style ? `${selection.style} wallpapers`.trim() : '');
    setSaveNote('');
    setSaveOpen(true);
  };

  const saveCurrentRecipe = async () => {
    if (RECIPES.some((item) => sameName(item.name, saveName))) {
      setSaveNote('A built-in recipe already has that name. Please pick another one.');
      return;
    }
    const result = await saveUserRecipe({
      name: saveName,
      description: saveDescription,
      prompt: composed.prompt,
      negative: composed.negative,
    });
    if (!result.ok) {
      setSaveNote(result.message || 'Could not save that recipe on this phone.');
      return;
    }
    setSaveOpen(false);
    setSaveName('');
    setSaveDescription('');
    setSaveNote('');
    await refreshRecipeStore();
  };

  const confirmDeleteRecipe = (name) => {
    Alert.alert(
      `Delete "${name}"?`,
      'This removes your saved recipe from this phone. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteUserRecipe(name);
            // Deleting the recipe being previewed must not leave the screen
            // pointing at something that no longer exists.
            if (sameName(name, recipeName)) {
              setRecipeName(null);
              setRecipeValues({});
            }
            await refreshRecipeStore();
          },
        },
      ]
    );
  };

  // A session snapshots the rows, the recipe and the prompt exactly as
  // previewed, so loading it later reproduces this screen byte for byte. The
  // Generate-side fields this screen does not own (size, seed, engine) are
  // simply absent - a Generate-side load leaves them alone.
  const saveCurrentSession = async (name) => {
    const fields = {
      ...selection,
      recipeName: recipe ? recipe.name : '',
      recipeValues: recipe ? recipeValues : {},
      prompt: preview,
      negative,
    };
    const result = await saveSession(name, fields);
    if (result.ok) {
      await refreshSessions();
    }
    return result;
  };

  const loadSession = (session) => {
    // A session with no Build fields (saved on Generate before any setup was
    // persisted) leaves these rows alone rather than wiping them.
    if (sessionHasBuildFields(session)) {
      setSelection({ ...EMPTY_SELECTION, ...sessionBuildSelection(session) });
      const restored = sessionRecipe(session);
      if (restored) {
        setRecipeName(restored.name);
        setRecipeValues(restored.values);
      } else {
        setRecipeName(null);
        setRecipeValues({});
      }
      setSheet(null);
    }
    setSessionsOpen(false);
  };

  const removeSession = async (session) => {
    await deleteSession(session.id);
    await refreshSessions();
  };

  const usePrompt = () => {
    if (!preview) {
      return;
    }
    // The nonce makes sending the same prompt twice still update Generate.
    // The Avoid list travels with its own payload and nonce, so a prompt-only
    // handoff (or a repeated one) can never carry a stale negative across.
    // Build is pushed on the root stack, above the tabs. Generate is a tab
    // screen, so route through Tabs instead of asking the stack for a name it
    // does not contain.
    navigation.navigate('Tabs', {
      screen: 'Generate',
      params: {
        builtPrompt: preview,
        builtPromptNonce: Date.now(),
        builtNegative: negative,
        builtNegativeNonce: Date.now(),
      },
    }, { pop: true });
  };

  const toggleSubjectLiteral = () => {
    setSubjectLiteral((current) => {
      const next = !current;
      saveSubjectLiteral(next);
      return next;
    });
  };

  const toggleChristmasPack = () => {
    setXmasPack((current) => {
      const next = !current;
      saveChristmasPack(next);
      return next;
    });
  };

  const openRow = (row) => {
    setSheet({ kind: 'row', key: row.key });
  };

  // One option row (label left, current pick + chevron right). Shared by the
  // everyday rows and the tucked-away More options rows so they always match.
  const renderRow = (row) => {
    const value = selection[row.key];
    return (
      <Pressable
        key={row.key}
        style={styles.row}
        onPress={() => openRow(row)}
        accessibilityRole="button"
      >
        <Text style={styles.rowLabel}>{row.label}</Text>
        <View style={styles.rowValueWrap}>
          <Text
            style={[styles.rowValue, !value && styles.rowValueEmpty]}
            numberOfLines={1}
          >
            {value || 'Any'}
          </Text>
          <Text style={styles.rowChevron}>▸</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          // End the scroll clear of the pinned action bar measured below.
          { paddingBottom: barHeight + spacing.lg },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.hintLine}>
          1 Pick a few options {'→'} 2 Check the preview {'→'} 3 Use this prompt
        </Text>
        <Text style={styles.intro}>
          {recipe
            ? 'Pick a value for each slot, type your own, or roll them all. Anything you leave unset simply drops out of the sentence.'
            : 'Tap a row to choose, or type your own value in the sheet. Anything left unset is simply left out of the prompt.'}
        </Text>

        {/* Surprise me is the one way to roll a random prompt here, so it gets
            a full-width button right at the top - the same place the desktop
            sidebar gives it. In a recipe it fills every slot (Roll all). */}
        <Pressable
          style={styles.surpriseButton}
          onPress={recipe ? rollAll : randomise}
          disabled={recipe ? !recipeIsUsable(recipe) : false}
          accessibilityRole="button"
          accessibilityLabel={recipe ? 'Roll all slots' : 'Surprise me - fill the rows with random picks'}
        >
          <Text style={styles.surpriseButtonText}>
            {recipe ? (recipeIsUsable(recipe) ? '🎲 Roll all' : 'Ready to use') : xmasPack ? '🎄 Surprise me' : '🎲 Surprise me'}
          </Text>
        </Pressable>

        {/* The Christmas pack switch lives here, where it applies: on, every
            picker below narrows to festive options and Randomise stays inside
            the pack. It persists between visits. */}
        <Pressable
          style={[styles.packRow, xmasPack && styles.packRowActive]}
          onPress={toggleChristmasPack}
          accessibilityRole="button"
          accessibilityState={{ selected: xmasPack }}
        >
          <Text style={styles.packRowText}>
            🎄 Christmas pack: {xmasPack ? 'On' : 'Off'}
          </Text>
          <Text style={styles.packRowHint}>
            {xmasPack
              ? 'Pickers show festive options only and Randomise stays inside the pack.'
              : 'Narrow every picker to Christmas-friendly picks (Santa, snow, candlelight, red and gold).'}
          </Text>
        </Pressable>

        {recipe ? (
          <>
            {recipe.description ? (
              <Text style={styles.recipeDescription}>{recipe.description}</Text>
            ) : null}
            {recipeSlots(recipe).map((slot) => {
              const value = recipeValues[slot] || '';
              return (
                <Pressable
                  key={slot}
                  style={styles.row}
                  onPress={() => setSheet({ kind: 'slot', key: slot })}
                  accessibilityRole="button"
                >
                  <Text style={styles.rowLabel}>{slotLabel(slot)}</Text>
                  <View style={styles.rowValueWrap}>
                    <Text
                      style={[styles.rowValue, !value && styles.rowValueEmpty]}
                      numberOfLines={1}
                    >
                      {value || 'Any'}
                    </Text>
                    <Text style={styles.rowChevron}>▸</Text>
                  </View>
                </Pressable>
              );
            })}
          </>
        ) : (
          <>
            {MAIN_ROWS.map(renderRow)}
            {/* Mode, Style, Colour and Atmosphere start tucked under this row,
                the same way the desktop sidebar hides them behind More options.
                The count shows picks made in there so they are not forgotten. */}
            <Pressable
              style={styles.row}
              onPress={() => setMoreOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: moreOpen }}
              accessibilityLabel="More options"
            >
              <Text style={styles.rowLabel}>More options</Text>
              <View style={styles.rowValueWrap}>
                {moreSetCount > 0 ? (
                  <Text style={styles.rowValue}>{moreSetCount} set</Text>
                ) : null}
                <Text style={styles.rowChevron}>{moreOpen ? '▾' : '▸'}</Text>
              </View>
            </Pressable>
            {moreOpen ? (
              <>
                {MORE_ROWS.map(renderRow)}
                {/* Desktop's "Keep Typed Subject Literal": on, the Subject row's
                    text is used verbatim; off, bank aliases enrich it ("tree frog"
                    -> "detailed tree frog on branch"). Persisted across visits. */}
                <Pressable
                  style={styles.subjectLockRow}
                  onPress={toggleSubjectLiteral}
                  accessibilityRole="button"
                  accessibilityState={{ selected: subjectLiteral }}
                >
                  <Text style={styles.subjectLockText}>
                    Keep subject literal: {subjectLiteral ? 'On' : 'Off'}
                  </Text>
                  <Text style={styles.subjectLockHint}>
                    {subjectLiteral
                      ? 'Your subject reaches the prompt exactly as picked.'
                      : 'Bank aliases enrich the subject, e.g. "tree frog" -> "detailed tree frog on branch".'}
                  </Text>
                </Pressable>
              </>
            ) : null}
          </>
        )}

        {/* Recipes and Sessions are power features, so they sit below the
            everyday rows: still one tap away, but they no longer push the
            eight pickers down the first screen. The Recipe row stays put in
            recipe mode, so there is always one tap back to the list. */}
        <Pressable
          style={[styles.row, recipe && styles.rowActive]}
          onPress={() => setRecipeListOpen(true)}
          accessibilityRole="button"
          accessibilityState={{ expanded: recipeListOpen }}
        >
          <Text style={styles.rowLabel}>Recipe</Text>
          <View style={styles.rowValueWrap}>
            <Text
              style={[styles.rowValue, !recipe && styles.rowValueEmpty]}
              numberOfLines={1}
            >
              {recipe ? recipe.name : 'None'}
            </Text>
            <Text style={styles.rowChevron}>▸</Text>
          </View>
        </Pressable>

        {/* Sessions sit under Recipes: both remember setups, but a session
            also carries the prompt and (when saved on Generate) the engine
            and size, where a recipe is only the sentence. */}
        <Pressable
          style={styles.row}
          onPress={() => setSessionsOpen(true)}
          accessibilityRole="button"
        >
          <Text style={styles.rowLabel}>Sessions</Text>
          <View style={styles.rowValueWrap}>
            <Text
              style={[styles.rowValue, sessions.length === 0 && styles.rowValueEmpty]}
              numberOfLines={1}
            >
              {sessions.length > 0 ? `${sessions.length} saved` : 'None'}
            </Text>
            <Text style={styles.rowChevron}>▸</Text>
          </View>
        </Pressable>

        <Text style={styles.sectionLabel}>Preview</Text>
        <View style={styles.previewCard}>
          <Text style={preview ? styles.previewText : styles.previewPlaceholder}>
            {preview ||
              (recipe
                ? 'Pick or roll the slots and your prompt appears here.'
                : 'Pick a few options and your prompt appears here.')}
          </Text>
          {/* A mode brings its own negative list to Generate's Avoid field, so
              say so here - that field lives behind "More options" over there. */}
          {negative !== '' && (
            <Text style={styles.previewModeHint}>
              {selection.mode} also fills the Avoid list with its own negatives.
            </Text>
          )}
          {recipe && (
            <Text style={styles.previewModeHint}>
              {unsetSlots.length === 0
                ? 'Every slot is set.'
                : `${unsetSlots.length} slot${unsetSlots.length === 1 ? '' : 's'} not set - those clauses are left out.`}
            </Text>
          )}
        </View>

        {/* A strengthen suggestion was applied - the preview shows the
            strengthened text until this is tapped. */}
        {promptOverride && (
          <Pressable style={styles.overrideRow} onPress={() => setPromptOverride(null)}>
            <Text style={styles.overrideText}>
              Strengthened prompt applied - tap to reset to the composed text.
            </Text>
          </Pressable>
        )}

        {/* Prompt check audits the composed prompt against the rows - normal
            mode only, since a recipe's slots are not the row selection. */}
        <View style={styles.buttonRow}>
          {!recipe && (
            <Pressable
              style={styles.secondaryButton}
              onPress={() => setCheckOpen(true)}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryButtonText}>Check prompt</Text>
            </Pressable>
          )}
          <Pressable style={styles.secondaryButton} onPress={clearAll} accessibilityRole="button">
            <Text style={styles.secondaryButtonText}>Clear all</Text>
          </Pressable>
        </View>

        {/* Clear all is one tap, so it has to be one tap back. */}
        {undo && (
          <View style={styles.undoBar}>
            <Text style={styles.undoText}>Cleared everything.</Text>
            <Pressable style={styles.undoAction} onPress={restoreCleared} accessibilityRole="button">
              <Text style={styles.undoActionText}>Undo</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Pinned to the bottom of the screen (a sibling of the scroll view, so
          the layout keeps the action visible without absolute positioning).
          The scroll content reserves this bar's measured height as padding. */}
      <View
        style={[styles.footerBar, { paddingBottom: insets.bottom + spacing.sm }]}
        onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
      >
        <Pressable
          style={[styles.primaryButton, !preview && styles.primaryButtonDisabled]}
          onPress={usePrompt}
          disabled={!preview}
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>Use this prompt</Text>
        </Pressable>
      </View>

      <Modal
        visible={activeSheet !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet(null)}
      >
        {/* The sheet is anchored to the bottom of its own window, so it needs its
            own keyboard avoidance: the screen's KeyboardAvoidingView cannot reach
            inside a Modal. Without this the custom field and the lower options
            sit behind the keyboard on iOS. On Android a Modal is its own
            window, so adjustResize never reaches it - 'height' shrinks this
            view by the keyboard height instead. */}
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable style={styles.backdrop} onPress={() => setSheet(null)}>
            {/* Stop taps inside the sheet from closing it. */}
            <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={() => {}}>
              {activeSheet && (
                <>
                  <Text style={styles.sheetTitle}>{activeSheet.title}</Text>
                  {activeSheet.hint ? (
                    <Text style={styles.sheetHint}>{activeSheet.hint}</Text>
                  ) : null}
                  <View style={styles.customEntry}>
                    <TextInput
                      style={styles.customInput}
                      value={customText}
                      onChangeText={setCustomText}
                      placeholder="Or type your own value…"
                      placeholderTextColor={colors.muted}
                      maxLength={80}
                      returnKeyType="done"
                      onSubmitEditing={submitCustom}
                      blurOnSubmit={false}
                    />
                    <Pressable
                      style={[styles.customUse, !customText.trim() && styles.customUseDisabled]}
                      onPress={submitCustom}
                      disabled={!customText.trim()}
                    >
                      <Text style={styles.customUseText}>Use</Text>
                    </Pressable>
                  </View>
                  {activeSheet.options.length >= FILTER_THRESHOLD ? (
                    <View style={styles.customEntry}>
                      <TextInput
                        style={styles.customInput}
                        value={query}
                        onChangeText={setQuery}
                        placeholder={`Filter ${activeSheet.title.toLowerCase()} options…`}
                        placeholderTextColor={colors.muted}
                        autoCorrect={false}
                        autoCapitalize="none"
                      />
                    </View>
                  ) : null}
                  <FlatList
                    data={visibleOptions}
                    keyExtractor={(item) => item}
                    keyboardShouldPersistTaps="handled"
                    // Dragging the list puts the keyboard away, so the options
                    // underneath it can be reached without closing the sheet.
                    keyboardDismissMode="on-drag"
                    ListHeaderComponent={
                      <View>
                        {searchTerm === '' && favouriteOptions.length > 0 ? (
                          <View style={styles.recentBlock}>
                            <Text style={styles.recentLabel}>★ Favourites</Text>
                            {favouriteOptions.map((value) => {
                              const selected = activeSheet.value === value;
                              return (
                                <Pressable
                                  key={value}
                                  style={[styles.optionRow, selected && styles.optionRowActive]}
                                  onPress={() => {
                                    activeSheet.pick(value);
                                    setSheet(null);
                                  }}
                                >
                                  <Text
                                    style={[styles.optionText, selected && styles.optionTextActive]}
                                  >
                                    {value}
                                  </Text>
                                  {selected && <Text style={styles.optionCheck}>✓</Text>}
                                </Pressable>
                              );
                            })}
                          </View>
                        ) : null}
                        {searchTerm === '' && recentValues.length > 0 ? (
                          <View style={styles.recentBlock}>
                            <Text style={styles.recentLabel}>Recent</Text>
                            <View style={styles.suggestionChips}>
                              {recentValues.map((value) => (
                                <Pressable
                                  key={value}
                                  style={styles.suggestionChip}
                                  onPress={() => {
                                    activeSheet.pick(value);
                                    setSheet(null);
                                  }}
                                >
                                  <Text style={styles.suggestionText}>{value}</Text>
                                </Pressable>
                              ))}
                            </View>
                          </View>
                        ) : null}
                        <Pressable
                          style={styles.clearEntry}
                          onPress={() => activeSheet.clear()}
                        >
                          <Text style={styles.clearEntryText}>Clear this choice</Text>
                        </Pressable>
                      </View>
                    }
                    ListEmptyComponent={
                      <Text style={styles.recipeEmpty}>
                        Nothing matches that filter. The field above still takes anything you
                        type.
                      </Text>
                    }
                    renderItem={({ item }) => {
                      const selected = activeSheet.value === item;
                      const pinned = pinBank ? isPinned(pins, pinBank, item) : false;
                      return (
                        // The row is a View holding two buttons: the label picks
                        // the value, the star only pins it. Keeping them apart
                        // means a star tap can never choose the option.
                        <View style={[styles.optionRow, selected && styles.optionRowActive]}>
                          <Pressable
                            style={styles.optionPick}
                            onPress={() => {
                              activeSheet.pick(item);
                              setSheet(null);
                            }}
                            accessibilityRole="button"
                          >
                            <Text
                              style={[styles.optionText, selected && styles.optionTextActive]}
                            >
                              {item}
                            </Text>
                            {selected && <Text style={styles.optionCheck}>✓</Text>}
                          </Pressable>
                          {pinBank && (
                            <Pressable
                              style={styles.optionStar}
                              onPress={() => toggleOptionPin(item)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={
                                pinned ? `Unpin ${item}` : `Pin ${item} as a favourite`
                              }
                              accessibilityState={{ selected: pinned }}
                            >
                              <Text
                                style={[
                                  styles.optionStarText,
                                  pinned && styles.optionStarTextOn,
                                ]}
                              >
                                {pinned ? '★' : '☆'}
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      );
                    }}
                  />
                </>
              )}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* The recipe picker: starred recipes first, the save panel swaps in over
          the list so nothing else has to move. */}
      <Modal
        visible={recipeListOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setRecipeListOpen(false);
          setSaveOpen(false);
        }}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => {
              setRecipeListOpen(false);
              setSaveOpen(false);
            }}
          >
            <Pressable
              style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}
              onPress={() => {}}
            >
              <Text style={styles.sheetTitle}>Recipes</Text>
              {saveOpen ? (
                <View style={styles.savePanel}>
                  <Text style={styles.saveLabel}>Name</Text>
                  <TextInput
                    style={styles.saveInput}
                    value={saveName}
                    onChangeText={setSaveName}
                    placeholder="e.g. misty forest at dawn"
                    placeholderTextColor={colors.muted}
                    maxLength={60}
                    autoFocus
                  />
                  <Text style={styles.saveLabel}>Description (optional)</Text>
                  <TextInput
                    style={styles.saveInput}
                    value={saveDescription}
                    onChangeText={setSaveDescription}
                    placeholder="What this recipe is for"
                    placeholderTextColor={colors.muted}
                    maxLength={120}
                  />
                  {saveNote ? <Text style={styles.saveNote}>{saveNote}</Text> : null}
                  <View style={styles.buttonRow}>
                    <Pressable
                      style={styles.secondaryButton}
                      onPress={() => {
                        setSaveOpen(false);
                        setSaveNote('');
                      }}
                    >
                      <Text style={styles.secondaryButtonText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      style={[
                        styles.primaryButton,
                        styles.saveButton,
                        !saveName.trim() && styles.primaryButtonDisabled,
                      ]}
                      onPress={saveCurrentRecipe}
                      disabled={!saveName.trim()}
                    >
                      <Text style={styles.primaryButtonText}>Save recipe</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  <Text style={styles.recipeIntro}>
                    A recipe swaps the rows for its own slots and template. Star the ones you
                    use most - they move to the top.
                  </Text>
                  <Pressable style={styles.optionRow} onPress={useNormalBuilder}>
                    <Text style={[styles.optionText, !recipe && styles.optionTextActive]}>
                      Use the normal builder
                    </Text>
                    {!recipe && <Text style={styles.optionCheck}>✓</Text>}
                  </Pressable>
                  <Pressable style={styles.optionRow} onPress={startSaveRecipe}>
                    <Text style={styles.optionText}>Save what I have chosen…</Text>
                  </Pressable>
                  <Pressable style={styles.optionRow} onPress={importRecipeFile}>
                    <Text style={styles.optionText}>Import a recipe (.json)…</Text>
                  </Pressable>
                  <FlatList
                    data={displayOrder.map((index) => allRecipes[index])}
                    keyExtractor={(item) => item.name}
                    keyboardShouldPersistTaps="handled"
                    ListEmptyComponent={
                      <Text style={styles.recipeEmpty}>
                        No recipes on this phone yet - save one from what you have chosen.
                      </Text>
                    }
                    renderItem={({ item }) => {
                      const active = recipe ? sameName(item.name, recipe.name) : false;
                      const starred = favourites.some((name) => sameName(name, item.name));
                      const mine = !RECIPES.some((entry) => sameName(entry.name, item.name));
                      return (
                        <View style={[styles.recipeRow, active && styles.recipeRowActive]}>
                          <Pressable
                            style={styles.recipeStar}
                            onPress={() => starRecipe(item.name)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={
                              starred
                                ? `Remove ${item.name} from favourites`
                                : `Add ${item.name} to favourites`
                            }
                            accessibilityState={{ selected: starred }}
                          >
                            <Text
                              style={[styles.recipeStarText, starred && styles.recipeStarTextOn]}
                            >
                              {starred ? '★' : '☆'}
                            </Text>
                          </Pressable>
                          <Pressable
                            style={styles.recipeRowMain}
                            onPress={() => chooseRecipe(item.name)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                          >
                            <Text
                              style={[styles.rowLabel, active && styles.recipeRowNameActive]}
                              numberOfLines={1}
                            >
                              {item.name}
                            </Text>
                            {item.description ? (
                              <Text style={styles.recipeRowDescription} numberOfLines={2}>
                                {item.description}
                              </Text>
                            ) : null}
                            {mine ? <Text style={styles.recipeMine}>Yours</Text> : null}
                          </Pressable>
                          <Pressable
                            style={styles.recipeDelete}
                            onPress={() => exportRecipe(item)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={`Export ${item.name}`}
                          >
                            <Text style={styles.recipeExportText}>{'\u21EA'}</Text>
                          </Pressable>
                          {mine && (
                            <Pressable
                              style={styles.recipeDelete}
                              onPress={() => confirmDeleteRecipe(item.name)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={`Delete ${item.name}`}
                            >
                              <Text style={styles.recipeDeleteText}>×</Text>
                            </Pressable>
                          )}
                        </View>
                      );
                    }}
                  />
                </>
              )}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* Prompt check: which rows landed in the composed prompt, plus the
          desktop's colour/mood strengthen suggestions. Read-only until the
          owner taps "Use strengthened prompt". */}
      <Modal
        visible={checkOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCheckOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable style={styles.backdrop} onPress={() => setCheckOpen(false)}>
            <Pressable
              style={[styles.sheet, styles.checkSheet, { paddingBottom: insets.bottom + spacing.md }]}
              onPress={() => {}}
            >
              <Text style={styles.sheetTitle}>Prompt check</Text>
              {auditResult && (
                <ScrollView style={styles.checkScroll} showsVerticalScrollIndicator={false}>
                  {auditResult.rows.map((row) => (
                    <View key={row.key} style={styles.checkRow}>
                      <Text
                        style={[
                          styles.checkMark,
                          !row.present && styles.checkMarkUnset,
                          row.present && row.inPrompt && styles.checkMarkOk,
                          row.warning && styles.checkMarkWarn,
                        ]}
                      >
                        {row.present ? (row.inPrompt ? '✓' : '!') : '–'}
                      </Text>
                      <View style={styles.checkRowMain}>
                        <Text style={styles.checkLabel}>{row.label}</Text>
                        <Text
                          style={[
                            styles.checkValue,
                            !row.present && styles.checkValueUnset,
                            row.warning && styles.checkValueWarn,
                          ]}
                          numberOfLines={2}
                        >
                          {row.present ? row.value : '(not set)'}
                        </Text>
                      </View>
                    </View>
                  ))}

                  {(auditResult.suggestions.color || auditResult.suggestions.mood) && (
                    <View style={styles.checkSuggestCard}>
                      <Text style={styles.checkSuggestTitle}>Strengthen suggestions</Text>
                      {auditResult.suggestions.color && (
                        <Text style={styles.checkSuggestText} numberOfLines={3}>
                          Colour: {auditResult.suggestions.color.from} → {auditResult.suggestions.color.to}
                        </Text>
                      )}
                      {auditResult.suggestions.mood && (
                        <Text style={styles.checkSuggestText} numberOfLines={3}>
                          Mood: {auditResult.suggestions.mood.from} → {auditResult.suggestions.mood.to}
                        </Text>
                      )}
                      {auditResult.strengthenedPrompt && (
                        <Pressable
                          style={styles.checkApply}
                          onPress={() => {
                            setPromptOverride(auditResult.strengthenedPrompt);
                            setCheckOpen(false);
                          }}
                        >
                          <Text style={styles.checkApplyText}>Use strengthened prompt</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </ScrollView>
              )}
              <Pressable style={styles.checkClose} onPress={() => setCheckOpen(false)}>
                <Text style={styles.checkCloseText}>Close</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <SessionSheet
        visible={sessionsOpen}
        onClose={() => setSessionsOpen(false)}
        sessions={sessions}
        nameHint={defaultSessionName({ ...selection, prompt: preview })}
        onSave={saveCurrentSession}
        onLoad={loadSession}
        onDelete={removeSession}
      />

    </KeyboardAvoidingView>
  );
}

const styles = themedStyles(() => ({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: spacing.lg,
    // Centred reading column on a wide window; no effect on a phone.
    width: '100%',
    maxWidth: layout.contentMaxWidth + spacing.lg * 2,
    alignSelf: 'center',
  },
  intro: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: spacing.md,
  },
  hintLine: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: spacing.xs,
  },
  // Pinned bottom action bar - same pattern as GenerateScreen's actionBar.
  footerBar: {
    backgroundColor: colors.bg,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  packRow: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  packRowActive: {
    borderColor: colors.accent,
  },
  packRowText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  packRowHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
    marginBottom: spacing.sm,
  },
  // A recipe being active gets the accent ring,
  // so the Recipes row reads as "in use" at a glance.
  rowActive: {
    borderColor: colors.accent,
  },
  rowLabel: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  rowValueWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    marginLeft: spacing.md,
  },
  rowValue: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  rowValueEmpty: {
    color: colors.muted,
    fontWeight: '500',
  },
  rowChevron: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
    marginLeft: spacing.sm,
  },
  suggestionChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  suggestionChip: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  suggestionChipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  suggestionText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '600',
  },
  suggestionTextActive: {
    color: colors.bg,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  previewCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  previewText: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
  },
  previewPlaceholder: {
    color: colors.muted,
    fontSize: 14,
    fontStyle: 'italic',
  },
  previewModeHint: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
    marginTop: spacing.sm,
  },
  subjectLockRow: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.lg,
  },
  subjectLockText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  subjectLockHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  overrideRow: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.lg,
  },
  overrideText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
    textAlign: 'center',
  },
  surpriseButton: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  surpriseButtonText: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  checkSheet: {
    maxHeight: '75%',
  },
  checkScroll: {
    flexGrow: 0,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
  },
  checkMark: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: '800',
    width: 22,
  },
  checkMarkOk: {
    color: colors.accent,
  },
  checkMarkWarn: {
    color: colors.danger,
  },
  checkMarkUnset: {
    color: colors.muted,
    opacity: 0.5,
  },
  checkRowMain: {
    flex: 1,
  },
  checkLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  checkValue: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 19,
  },
  checkValueUnset: {
    color: colors.muted,
    fontStyle: 'italic',
  },
  checkValueWarn: {
    color: colors.danger,
  },
  checkSuggestCard: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  checkSuggestTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: spacing.xs,
  },
  checkSuggestText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  checkApply: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  checkApplyText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '800',
  },
  checkClose: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  checkCloseText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
  recipeDescription: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: spacing.sm,
  },
  // One recipe in the picker: star, name + description, and (for the owner's
  // own recipes) a delete button.
  recipeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  recipeRowActive: {
    backgroundColor: colors.cardAlt,
  },
  recipeRowMain: {
    flex: 1,
    marginRight: spacing.sm,
  },
  recipeRowNameActive: {
    color: colors.accent,
  },
  // Sits beside Cancel in the save panel, so it must not be full-bleed.
  saveButton: {
    flex: 1,
    paddingVertical: 13,
  },
  recipeRowDescription: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  recipeEmpty: {
    color: colors.muted,
    fontSize: 14,
    fontStyle: 'italic',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 15,
    alignItems: 'center',
    // Same reading column as the form above it, on a wide window.
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: colors.bg,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  // Deliberately lighter than colors.card and outlined, with light labels:
  // the fill stays visible against the screen background.
  secondaryButton: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  // Hosts the sheet inside the Modal's own window, so the sheet can lift above
  // the keyboard (see the Modal above).
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderColor: colors.border,
    borderWidth: 1,
    maxHeight: '65%',
    paddingTop: spacing.md,
  },
  sheetTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  // One-line plain-English hint for the row whose sheet is open (desktop's
  // hover hints, shown here where there is no hover to rely on).
  sheetHint: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  // The "type your own" row at the top of every option sheet.
  customEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  customInput: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  customUse: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
  },
  customUseDisabled: {
    opacity: 0.4,
  },
  customUseText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
  },
  // "Recent" chips at the top of a sheet, above the clear entry.
  recentBlock: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  recentLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: spacing.xs,
  },
  // The Clear all undo offer, right under the buttons it reverses.
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.noticeBg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginTop: spacing.sm,
  },
  undoText: {
    color: colors.text,
    fontSize: 13,
    flexShrink: 1,
  },
  undoAction: {
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  undoActionText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '800',
  },
  clearEntry: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  clearEntryText: {
    color: colors.danger,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  optionRowActive: {
    backgroundColor: colors.cardAlt,
  },
  optionText: {
    color: colors.text,
    fontSize: 15,
  },
  optionTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  optionCheck: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '800',
  },
  // The pin star sits at the end of every option row; the label beside it is
  // its own pressable so starring never picks the value.
  optionPick: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionStar: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  optionStarText: {
    color: colors.muted,
    fontSize: 18,
  },
  optionStarTextOn: {
    color: colors.warn,
  },
  recipeIntro: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  savePanel: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  saveLabel: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  saveInput: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  saveNote: {
    color: colors.warn,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.sm,
  },
  recipeStar: {
    paddingRight: spacing.md,
    paddingVertical: spacing.xs,
  },
  recipeStarText: {
    color: colors.muted,
    fontSize: 20,
  },
  recipeStarTextOn: {
    color: colors.warn,
  },
  recipeMine: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  recipeDelete: {
    paddingLeft: spacing.md,
    paddingVertical: spacing.xs,
  },
  recipeDeleteText: {
    color: colors.danger,
    fontSize: 16,
    fontWeight: '700',
  },
  recipeExportText: {
    color: colors.muted,
    fontSize: 16,
    fontWeight: '700',
  },
}));
