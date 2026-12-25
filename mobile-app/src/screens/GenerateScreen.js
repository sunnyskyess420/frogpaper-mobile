// Generate - create a wallpaper from a text prompt.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import api from '../services/api';
import { getByokSnapshot, getByokSnapshotAsync, isOfflineError } from '../services/api';
import {
  MAX_QUEUE,
  cancelQueueRun,
  describeQueueRun,
  enqueue,
  listQueue,
  processQueue,
  removeFromQueue,
} from '../services/generationQueue';
import { capabilities, setAsWallpaper } from '../services/deviceMedia';
import {
  isProviderUsable,
  loadEnginePreference,
  resolveEnginePreference,
  saveEnginePreference,
} from '../services/enginePreference';
import { saveWallpaper } from '../services/saveTarget';
import { PHONE, getGallerySource } from '../services/gallerySource';
import { saveLocalImage } from '../services/localGallery';
import { appendPreset, clearPresetText } from '../services/negativePresets';
import { mergeSmartNegatives, smartNegativeTerms } from '../services/smartNegatives';
import {
  loadGeneratePrefs,
  loadSmartNegatives,
  saveGeneratePrefs,
  saveSmartNegatives,
} from '../services/promptPrefs';
import NEGATIVE_PRESETS from '../data/negativePresets.json';
import WallpaperImage from '../components/WallpaperImage';
import ProviderFallbackNotice from '../components/ProviderFallbackNotice';
import ByokHelpModal from '../components/ByokHelpModal';
import SessionSheet from '../components/SessionSheet';
import Hoverable from '../components/Hoverable';
import { loadSelection } from '../services/builderMemory';
import {
  defaultSessionName,
  deleteSession,
  listSessions,
  saveSession,
  sessionGenerateFields,
} from '../services/sessionStore';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { IDEAS, FAVORITES_KEY } from '../services/promptLibrary';
import { surprisePrompt } from '../services/promptComposer';

const SIZE_PRESETS = [
  { id: 'phone', label: 'Phone portrait', width: 1080, height: 1920 },
  { id: 'square', label: 'Square', width: 1024, height: 1024 },
  { id: 'landscape', label: 'Landscape', width: 1920, height: 1080 },
];

// Quick negatives, ported from the desktop app's preset file. The last entry
// ("None (Custom Only)") carries no terms and clears the field instead.
// The file's styleDefaults are deliberately not surfaced here: they are keyed by
// the Build screen's mode slugs ("product-photo", "surreal", ...), and this
// screen has no style/mode selection to match them against, so there is no chip
// whose id could equal a default key.
const QUICK_NEGATIVES = Array.isArray(NEGATIVE_PRESETS.presets) ? NEGATIVE_PRESETS.presets : [];

// Friendly names for the "engine unavailable, used free fallback" notice, and
// the sentence itself, live in ProviderFallbackNotice so the result card and
// the full-screen Detail view always word it the same way.

export default function GenerateScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Wide browser windows move More options into an always-open side panel
  // and add keyboard shortcuts. Phones keep the collapsible row.
  const isDesktop = Platform.OS === 'web' && width >= 768;
  const [prompt, setPrompt] = useState('');
  const [negative, setNegative] = useState('');
  const [presetId, setPresetId] = useState('phone');
  const [providerId, setProviderId] = useState(null);
  const [providers, setProviders] = useState([]);
  // Set when a saved engine could not be honoured (gone, or a paid engine with
  // no saved key): one sentence explaining the free engine in use instead.
  const [engineNotice, setEngineNotice] = useState(null);
  // The BYOK help sheet is the only in-app place that explains how to obtain
  // keys. A locked engine chip opens it instead of swallowing the tap.
  const [byokHelpVisible, setByokHelpVisible] = useState(false);
  // null until a providers request fails: { offline }. Kept next to the list so
  // the AI Engine section can explain an empty list instead of just being blank.
  const [providersError, setProvidersError] = useState(null);
  const [providersBusy, setProvidersBusy] = useState(false);
  // Engine chips start folded into one row that names the current engine;
  // tapping the row opens the chips (default stays collapsed).
  const [engineOpen, setEngineOpen] = useState(false);
  const [byok, setByok] = useState({ gemini: false, huggingface: false, replicate: false });
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState(null);
  const [abortController, setAbortController] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [lastSeed, setLastSeed] = useState(null);
  const [seedInput, setSeedInput] = useState('');
  const [favorites, setFavorites] = useState([]);
  // Size / Avoid / Seed are one collapsed section: they are rarely touched and
  // used to push the action below the fold.
  const [moreOpen, setMoreOpen] = useState(false);
  // Set when a mode's negative list arrives from the Build screen, so the owner
  // knows why a long text appeared in the (now expanded) Avoid field.
  const [negativeNotice, setNegativeNotice] = useState(null);
  // Short line under the quick-negative chips naming what the last tap did
  // (added the terms, found them already present, or cleared the field).
  const [presetNotice, setPresetNotice] = useState(null);
  // Smart negatives (desktop parity): prompt trigger words append matching
  // avoid terms at generate time. Persisted - the desktop checkbox defaults on.
  const [smartNegatives, setSmartNegatives] = useState(true);
  // Measured height of the pinned action bar, so the scroll content can end
  // clear of it instead of underneath it.
  const [barHeight, setBarHeight] = useState(0);
  // Local-only: the idea list starts collapsed on every mount.
  const [ideasOpen, setIdeasOpen] = useState(false);
  // Requests parked for a later attempt (backend unreachable at the time).
  const [queue, setQueue] = useState([]);
  const [queueOffer, setQueueOffer] = useState(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueNotice, setQueueNotice] = useState(null);
  // Named sessions: whole setups saved on this phone, listed in the sheet.
  const [sessions, setSessions] = useState([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  // The AbortError from the Cancel button looks exactly like our own request
  // timeout, so track the intent instead of guessing from the error.
  const cancelledRef = useRef(false);
  // Always points at the latest generate(), so the one-shot handoff effect
  // below calls the current closure instead of the first render's.
  const generateRef = useRef(null);
  // The autoGenerateNonce already acted on, so a handoff fires exactly once
  // even if the screen re-renders or stale params linger.
  const autoGeneratedNonceRef = useRef(null);
  // Flips true once the remembered size/avoid settings have loaded, so the
  // debounced save below never writes defaults over stored values.
  const generatePrefsReadyRef = useRef(false);

  const preset = SIZE_PRESETS.find((item) => item.id === presetId);
  const selectedProvider = providers.find((p) => p.id === providerId) || null;
  // The chips and the restore decision share this rule (services/enginePreference).
  const isUsable = (p) => isProviderUsable(p, byok);
  // One-line "what is set" summary for the collapsed More options row.
  const moreSummary = [
    preset.label,
    negative.trim() ? 'avoid set' : 'no avoid',
    seedInput.trim() ? `seed ${seedInput.trim()}` : 'no seed',
  ].join(' · ');
  // Live preview of what the Smart negatives switch would append for the
  // prompt currently in the field - pure lookup, nothing is sent anywhere.
  const smartPreview = smartNegatives ? smartNegativeTerms(prompt) : [];

  const loadRecent = useCallback(async () => {
    try {
      const response = await api.recentPrompts(5);
      setRecent(response.prompts || []);
    } catch (err) {
      setRecent([]); // history is optional - never block generation on it
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProvidersBusy(true);
    try {
      const response = await api.providers();
      const activeProviders = response.providers || [];
      const byokSnap = (await getByokSnapshotAsync()) || { gemini: false, huggingface: false, replicate: false };
      setByok(byokSnap);
      setProviders(activeProviders);
      // Only the first successful load decides the engine, so a choice made in
      // this session is never overwritten by a later default. The saved engine
      // is validated against the live list - if it is gone, or it is a paid
      // engine whose key was cleared, the free default takes over and the
      // engine section says so instead of silently pretending it stuck.
      if (!providerId && activeProviders.length > 0) {
        const savedId = await loadEnginePreference();
        const resolved = resolveEnginePreference({
          savedId,
          providers: activeProviders,
          byok: byokSnap,
        });
        if (resolved.providerId) setProviderId(resolved.providerId);
        setEngineNotice(resolved.note);
      }
      setProvidersError(null);
    } catch (err) {
      console.error('Failed to load providers:', err);
      setProviders([]);
      // An empty section reads as "the feature is gone" - record why it is
      // empty so the section can say it out loud (offline vs server verdict).
      setProvidersError({ offline: isOfflineError(err) });
    } finally {
      setProvidersBusy(false);
    }
  }, [providerId]);

  useEffect(() => {
    loadRecent();
    loadProviders();
    loadSmartNegatives().then(setSmartNegatives).catch(() => {});
    // Remembered "More options": last-used size preset and Avoid text load
    // once, then every change is written back (debounced below).
    loadGeneratePrefs()
      .then((prefs) => {
        if (prefs.presetId && SIZE_PRESETS.some((item) => item.id === prefs.presetId)) {
          setPresetId(prefs.presetId);
        }
        if (typeof prefs.negative === 'string' && prefs.negative.length > 0) {
          setNegative(prefs.negative);
        }
      })
      .catch(() => {})
      .finally(() => {
        generatePrefsReadyRef.current = true;
      });
    listSessions()
      .then(setSessions)
      .catch(() => {}); // sessions are optional - never block the screen on them
  }, [loadRecent, loadProviders]);

  // Write the remembered settings back whenever they change. Debounced so
  // typing in Avoid does not hammer storage; skipped until the initial load
  // lands so defaults never overwrite stored values.
  useEffect(() => {
    if (!generatePrefsReadyRef.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      saveGeneratePrefs({ presetId, negative });
    }, 400);
    return () => clearTimeout(timer);
  }, [presetId, negative]);

  // Favorites (starred prompts) live only on the device. Cap is 12.
  useEffect(() => {
    AsyncStorage.getItem(FAVORITES_KEY)
      .then((raw) => {
        const list = raw ? JSON.parse(raw) : [];
        if (Array.isArray(list)) setFavorites(list.filter((x) => typeof x === 'string'));
      })
      .catch(() => {}); // favorites are optional - never block the screen on them
  }, []);

  // The Build screen hands its composed prompt back through route params, and
  // the full-screen Detail view's "Generate again" hands back the prompt the
  // image was made from. The nonce - not the text - is the dependency, so
  // sending the same prompt twice still refreshes the field.
  //
  // autoGenerate is a one-shot flag keyed by its own nonce: it fires the
  // generation immediately (the pinned bar shows its normal busy state), and
  // the ref guard keeps it to one run. A Build handoff never sets it, so it can
  // never start a generation by surprise even if params were merged.
  useEffect(() => {
    const built = route.params?.builtPrompt;
    if (typeof built !== 'string' || built.length === 0) {
      return;
    }
    setPrompt(built);
    const autoNonce = route.params?.autoGenerateNonce;
    if (
      route.params?.autoGenerate &&
      autoNonce &&
      autoGeneratedNonceRef.current !== autoNonce
    ) {
      autoGeneratedNonceRef.current = autoNonce;
      if (built.trim().length >= 3) {
        generateRef.current?.(built);
      }
    }
  }, [route.params?.builtPromptNonce, route.params?.autoGenerateNonce]);

  // A selected Build mode also hands back its negative list. It travels with
  // its own nonce, so editing Avoid by hand can never re-trigger this effect -
  // only an explicit Build handoff replaces what the owner typed. The section
  // is opened and a notice shown, so the filled field is never hidden behind
  // "More options". A no-mode handoff carries no negative (empty string) and
  // leaves the field alone rather than silently clearing it.
  useEffect(() => {
    const built = route.params?.builtNegative;
    if (typeof built !== 'string' || built.length === 0) {
      return;
    }
    setNegative(built);
    setMoreOpen(true);
    setNegativeNotice('Avoid filled from the Build screen - review or edit it below.');
    setPresetNotice(null);
  }, [route.params?.builtNegativeNonce]);

  // A handoff can arrive without a prompt: the image's stored metadata has
  // none, so nothing is fired. The prompt field is left untouched and this says
  // why, instead of generating from an empty prompt.
  useEffect(() => {
    const notice = route.params?.handoffNotice;
    if (typeof notice === 'string' && notice.length > 0) {
      setError(notice);
    }
  }, [route.params?.handoffNoticeNonce]);

  const persistFavorites = async (list) => {
    setFavorites(list);
    try {
      await AsyncStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
    } catch (err) {
      // storage full or unavailable - keep the in-memory list for this session
    }
  };

  const surpriseMe = () => {
    // Same as the Build screen's Randomise: a full prompt composed from the app's
    // real vocabulary, rather than one short line from the ideas list.
    setPrompt(surprisePrompt());
  };

  const toggleFavorite = () => {
    const text = prompt.trim();
    if (text.length < 3) {
      return;
    }
    if (favorites.includes(text)) {
      persistFavorites(favorites.filter((item) => item !== text));
    } else {
      persistFavorites([text, ...favorites].slice(0, 12));
    }
  };

  const removeFavorite = (text) => {
    persistFavorites(favorites.filter((item) => item !== text));
  };

  const reusePrompt = (item) => {
    setPrompt(item.prompt || '');
    setNegative(item.negative_prompt || '');
  };

  // ---- Sessions ---------------------------------------------------------
  const refreshSessions = async () => {
    try {
      setSessions(await listSessions());
    } catch (err) {
      // the list is informational only - never break the screen over it
    }
  };

  // A session saved here folds in the persisted Build selection, so it
  // restores both halves of the setup wherever it is loaded from.
  const saveCurrentSession = async (name) => {
    const build = await loadSelection();
    const fields = {
      ...build,
      prompt: prompt.trim(),
      negative: negative.trim(),
      presetId,
      seed: seedInput.trim(),
      providerId: providerId || '',
    };
    const result = await saveSession(name, fields);
    if (result.ok) {
      await refreshSessions();
    }
    return result;
  };

  const loadSession = (session) => {
    const fields = sessionGenerateFields(session);
    if (fields.prompt) {
      setPrompt(fields.prompt);
    }
    if (fields.negative) {
      setNegative(fields.negative);
      setMoreOpen(true);
      setNegativeNotice('Avoid filled from the saved session - review or edit it below.');
      setPresetNotice(null);
    }
    if (fields.presetId && SIZE_PRESETS.some((item) => item.id === fields.presetId)) {
      setPresetId(fields.presetId);
    }
    if (fields.seed) {
      setSeedInput(fields.seed);
    }
    // The engine is only swapped when it can be verified usable right now -
    // a locked or removed engine keeps the current one and says so, the same
    // rule a locked engine chip follows. With no provider list loaded yet
    // there is nothing to verify against, so the engine is left alone.
    if (fields.providerId && providers.length > 0) {
      const target = providers.find((p) => p.id === fields.providerId);
      if (target && isUsable(target)) {
        setProviderId(target.id);
        setEngineNotice(null);
        saveEnginePreference(target.id);
      } else {
        setEngineNotice(
          `That session used the ${target ? target.name : 'saved'} engine, which is not available - kept your current engine.`
        );
      }
    }
    setSessionsOpen(false);
  };

  const removeSession = async (session) => {
    await deleteSession(session.id);
    await refreshSessions();
  };

  // A quick-negative chip appends its terms to whatever is already in Avoid -
  // the owner's own words are kept, and a term already there is not repeated.
  // The blank "None (Custom Only)" entry clears the field, but only on this
  // explicit tap; nothing else on the screen ever clears it.
  const applyNegativePreset = (item) => {
    if (!item.terms || item.terms.trim() === '') {
      setNegative(clearPresetText());
      setNegativeNotice(null);
      setPresetNotice('Avoid list cleared.');
      return;
    }
    const { text, added } = appendPreset(negative, item.terms);
    setNegative(text);
    // The "filled from Build" note has served its purpose once the owner
    // starts shaping the list by hand.
    setNegativeNotice(null);
    setPresetNotice(
      added.length > 0 ? `Added: ${item.label}` : `Already in the list: ${item.label}`
    );
  };

  // The Smart negatives switch. Flipping it never edits the Avoid field - the
  // expansion happens at generate time so the owner's text stays exactly what
  // they typed, and the same merged list is what gets queued on failure.
  const toggleSmartNegatives = () => {
    setSmartNegatives((current) => {
      const next = !current;
      saveSmartNegatives(next);
      return next;
    });
    setPresetNotice(null);
    setNegativeNotice(null);
  };

  // ---- Offline queue -----------------------------------------------------
  // The count is refreshed on focus so it stays honest after Home silently
  // ran the queue in the background.
  const refreshQueue = useCallback(async () => {
    try {
      setQueue(await listQueue());
    } catch (err) {
      // the count is informational only - never break the screen over it
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshQueue();
    }, [refreshQueue])
  );

  const keepQueued = async () => {
    if (!queueOffer) {
      return;
    }
    const { dropped } = await enqueue(queueOffer);
    setQueue(await listQueue());
    setQueueOffer(null);
    setError(null);
    setQueueNotice({
      kind: 'ok',
      text: dropped
        ? 'Queue was full - the oldest request was dropped and this one was kept.'
        : 'Kept. It will generate as soon as the backend answers.',
    });
  };

  const runQueued = async () => {
    if (queueBusy) {
      return;
    }
    setQueueBusy(true);
    setQueueNotice({ kind: 'ok', text: 'Running queued requests...' });
    try {
      const summary = await processQueue({
        includeFailed: true, // an explicit tap is a manual retry
        onProgress: ({ attempted, total }) =>
          setQueueNotice({
            kind: 'ok',
            text: `Generating queued request ${attempted} of ${total}...`,
          }),
      });
      setQueue(await listQueue());
      setQueueNotice({
        kind: summary.stoppedOffline || summary.failed.length > 0 ? 'error' : 'ok',
        text: describeQueueRun(summary),
      });
      if (summary.succeeded.length > 0) {
        loadRecent();
      }
    } catch (err) {
      setQueueNotice({ kind: 'error', text: err.message || 'Could not run the queue.' });
    } finally {
      setQueueBusy(false);
    }
  };

  // Per-entry cancel: safe even mid-run - the queue re-checks the live list
  // before every request, so a removed entry is never generated.
  const removeQueued = async (id) => {
    await removeFromQueue(id);
    setQueue(await listQueue());
  };

  // Stop the run: aborts the in-flight request and skips everything behind it.
  const stopQueued = () => {
    cancelQueueRun();
    setQueueNotice({ kind: 'ok', text: 'Stopping - the current request will be cancelled.' });
  };

  const generate = async (overridePrompt) => {
    // One job at a time: a double tap must not start a second generation.
    if (loading) {
      return;
    }
    // The auto-generate handoff passes the prompt text; onPress handlers pass a
    // press event. Only a string counts as an override.
    const trimmed = (typeof overridePrompt === 'string' ? overridePrompt : prompt).trim();
    if (trimmed.length < 3) {
      setError('Describe your wallpaper in at least 3 characters.');
      return;
    }
    // Built once here so an offline failure can queue exactly what would have
    // been sent (prompt, size, engine and seed included). Style is chosen on
    // the Build screen and arrives already composed in the prompt text.
    const fullPrompt = trimmed;
    // Smart negatives scan the exact prompt being sent (a Build handoff or a
    // hand-typed one alike) and merge their terms into Avoid without ever
    // editing the field itself.
    const sentNegative = smartNegatives
      ? mergeSmartNegatives(negative, fullPrompt).text
      : negative.trim();
    const seedToUse = seedInput.trim() ? parseInt(seedInput.trim(), 10) : undefined;
    setLoading(true);
    setError(null);
    setResult(null);
    setSaveNotice(null);
    setQueueOffer(null);
    setQueueNotice(null);
    setElapsed(0);
    cancelledRef.current = false;

    const controller = new AbortController();
    setAbortController(controller);
    
    // Start elapsed time counter
    const startTime = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    
    try {
      const response = await api.generate({
        prompt: fullPrompt,
        negativePrompt: sentNegative || null,
        width: preset.width,
        height: preset.height,
        seed: seedToUse,
        provider: providerId,
        timeoutMs: 180000, // peak-hour cloud queues can outlast the 60s default
        signal: controller.signal,
      });
      setResult(response.image);
      setLastSeed(response.image.seed);
      setSeedInput(''); // Clear seed input after successful generation
      loadRecent(); // the new prompt should appear in history right away
      // Phone-gallery mode also keeps the owner's own work on the phone, so it
      // survives the server's storage being wiped. Fire-and-forget: the
      // handoff below must not wait on a download.
      getGallerySource()
        .then((source) => {
          if (source !== PHONE) {
            return null;
          }
          return saveLocalImage({
            remoteUrl: api.imageUrl(response.image.filename),
            filename: response.image.filename,
            meta: {
              source: PHONE,
              prompt: fullPrompt,
              negativePrompt: sentNegative || null,
              width: preset.width,
              height: preset.height,
              seed: response.image.seed === undefined ? null : response.image.seed,
              provider: providerId,
            },
          });
        })
        .catch(() => {});
      // Straight to the full-screen view so the result is on screen without
      // hunting for it. The result card stays mounted underneath (Generate is
      // still in the stack), so the fallback/queue/save state it shows is not
      // lost - and the fallback reason travels with the image as well.
      navigation.navigate('Detail', {
        filename: response.image.filename,
        fromGeneration: true,
        generationNonce: Date.now(),
        fallbackFrom: response.image.provider_fallback_from || null,
        fallbackReason: response.image.fallback_reason || null,
      });
    } catch (err) {
      if (cancelledRef.current || err.name === 'AbortError' || err.message?.includes('abort')) {
        setError('Generation cancelled.');
      } else {
        // The backend's "cause" detail carries the provider's own
        // plain-language reason (which engine failed, and why) - show it
        // under the headline instead of a bare "provider failed".
        const cause =
          err.details && typeof err.details.cause === 'string' ? err.details.cause : null;
        const headline = err.message || 'Generation failed. Is the backend running?';
        setError(cause ? `${headline}\n${cause}` : headline);
        // Nothing answered, so nothing was generated: offer to keep the
        // request instead of losing what the user just typed.
        if (isOfflineError(err)) {
          setQueueOffer({
            prompt: fullPrompt,
            negativePrompt: sentNegative || null,
            width: preset.width,
            height: preset.height,
            provider: providerId,
            seed: seedToUse === undefined ? null : seedToUse,
          });
        }
      }
    } finally {
      setLoading(false);
      setAbortController(null);
      clearInterval(timer);
    }
  };

  // Keep the handoff effect pointed at the latest closure.
  generateRef.current = generate;

  // Desktop web keyboard shortcuts: Ctrl+Enter generates, Ctrl+K clears the
  // prompt. The listener only exists on web, where a physical keyboard is.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return undefined;
    }
    const onKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      const key = (event.key || '').toLowerCase();
      if (key === 'enter') {
        event.preventDefault();
        generateRef.current?.();
      } else if (key === 'k') {
        event.preventDefault();
        setPrompt('');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const cancelGeneration = () => {
    cancelledRef.current = true;
    if (abortController) {
      abortController.abort();
    }
  };

  const saveResult = async () => {
    if (!result) {
      return;
    }
    setSaving(true);
    setSaveNotice(null);
    try {
      // Honours the Save location setting - gallery or the chosen SD folder.
      const saveResult = await saveWallpaper(api.imageUrl(result.filename), result.filename);
      setSaveNotice({ kind: saveResult.ok ? 'ok' : 'error', text: saveResult.message });
      if (saveResult.ok) {
        // Phone-gallery mode: a saved wallpaper also belongs in the phone's own
        // gallery, which is what the app shows by default.
        getGallerySource()
          .then((source) =>
            source === PHONE
              ? saveLocalImage({
                  remoteUrl: api.imageUrl(result.filename),
                  filename: result.filename,
                  meta: { source: PHONE, prompt: prompt.trim() || null },
                })
              : null
          )
          .catch(() => {});
      }
    } catch (err) {
      setSaveNotice({ kind: 'error', text: err.message || 'Could not save the image.' });
    } finally {
      setSaving(false);
    }
  };

  // Same service, busy state and feedback style as the Detail screen's
  // "Set as wallpaper" - the result card is the first place the owner sees the
  // image, so the action belongs here too.
  const setResultAsWallpaper = async () => {
    if (!result) {
      return;
    }
    setWallpaperBusy(true);
    setSaveNotice(null);
    try {
      const outcome = await setAsWallpaper(api.imageUrl(result.filename));
      setSaveNotice(
        outcome.ok
          ? { kind: 'ok', text: 'Wallpaper updated.' }
          : { kind: 'error', text: outcome.message || 'Could not set the wallpaper.' }
      );
    } catch (err) {
      setSaveNotice({ kind: 'error', text: err.message || 'Could not set the wallpaper.' });
    } finally {
      setWallpaperBusy(false);
    }
  };

  // More options content is shared: a collapsible block on a phone and an
  // always-open side panel on a wide desktop browser.
  const moreOptionsContent = (
    <>
    <Text style={styles.sectionLabel}>Size</Text>
    <View style={styles.presets}>
      {SIZE_PRESETS.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => setPresetId(item.id)}
          style={[styles.presetChip, presetId === item.id && styles.presetChipActive]}
        >
          <Text
            style={[styles.presetText, presetId === item.id && styles.presetTextActive]}
          >
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>

    <Text style={styles.sectionLabel}>Avoid (optional)</Text>
    {negativeNotice !== null && (
      <Text style={styles.negativeNotice}>{negativeNotice}</Text>
    )}
    <TextInput
      style={styles.negativeInput}
      maxLength={2200}
      value={negative}
      onChangeText={(text) => {
        setNegative(text);
        // The owner has taken over the field - the "filled from Build"
        // note has served its purpose.
        setNegativeNotice(null);
        setPresetNotice(null);
      }}
      placeholder="Things to avoid, e.g. text, watermark, people"
      placeholderTextColor={colors.muted}
    />

    {/* Quick negatives: one tap appends a preset's terms to whatever is
        already here. Appending only ever adds - the field is cleared
        only by the explicit "None (Custom Only)" chip below. */}
    {QUICK_NEGATIVES.length > 0 && (
      <>
        <Text style={styles.quickNegativesLabel}>Quick negatives</Text>
        <View style={styles.quickNegatives}>
          {QUICK_NEGATIVES.map((item) => (
            <Pressable
              key={item.id}
              style={styles.presetChip}
              onPress={() => applyNegativePreset(item)}
              accessibilityRole="button"
              accessibilityLabel={`Add preset: ${item.label}`}
              accessibilityHint={item.description || undefined}
            >
              <Text style={styles.presetText}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        {presetNotice !== null && (
          <Text style={styles.presetNotice}>{presetNotice}</Text>
        )}
      </>
    )}

    <Text style={styles.negativeHint}>
      Soft guidance only - the AI model does not support strict negative prompts.
    </Text>

    {/* Smart negatives: the desktop's trigger-word guardrails. The
        switch never edits the Avoid field - the matched terms are
        merged in at generate time and shown here as a preview. */}
    <View style={styles.smartRow}>
      <Pressable
        style={[styles.presetChip, smartNegatives && styles.presetChipActive]}
        onPress={toggleSmartNegatives}
        accessibilityRole="button"
        accessibilityState={{ selected: smartNegatives }}
        accessibilityLabel="Smart negatives"
      >
        <Text style={[styles.presetText, smartNegatives && styles.presetTextActive]}>
          Smart negatives: {smartNegatives ? 'On' : 'Off'}
        </Text>
      </Pressable>
    </View>
    <Text style={styles.negativeHint}>
      Words in the prompt like "space" or "forest" automatically avoid the things
      that usually wreck them.
    </Text>
    {smartNegatives && smartPreview.length > 0 && (
      <Text style={styles.smartAdds} numberOfLines={2}>
        Adds: {smartPreview.join(', ')}
      </Text>
    )}

    <Text style={styles.sectionLabel}>Seed (optional)</Text>
    <View style={styles.seedRow}>
      <TextInput
        style={styles.seedInput}
        placeholder="Random if empty"
        placeholderTextColor={colors.muted}
        value={seedInput}
        onChangeText={setSeedInput}
        keyboardType="number-pad"
        maxLength={9}
      />
      {lastSeed !== null && (
        <Pressable
          onPress={() => setSeedInput(String(lastSeed))}
          style={styles.seedChipButton}
        >
          <Text style={styles.seedChipText}>Reuse: {lastSeed}</Text>
        </Pressable>
      )}
    </View>
    <Text style={styles.seedHint}>
      Same seed + same prompt = same image. Leave empty for random.
    </Text>
    </>
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          isDesktop && styles.contentDesktop,
          // End the scroll clear of the pinned action bar measured below.
          { paddingBottom: barHeight + spacing.lg },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.page, isDesktop && styles.pageDesktop]}>
        <View style={[styles.mainColumn, isDesktop && styles.mainColumnDesktop]}>
        <Text style={styles.sectionLabel}>Describe your wallpaper</Text>
        <TextInput
          style={styles.input}
          multiline
          maxLength={600}
          value={prompt}
          onChangeText={setPrompt}
          placeholder="e.g. A serene frog pond at dusk, pastel colors"
          placeholderTextColor={colors.muted}
        />
        <View style={styles.inputMetaRow}>
          {isDesktop && (
            <Text style={styles.shortcutHint}>Ctrl+Enter generate · Ctrl+K clear</Text>
          )}
          <Text style={styles.charCount}>{prompt.length}/600</Text>
        </View>

        <Pressable
          style={styles.buildRow}
          onPress={() => navigation.navigate('Build')}
        >
          <Text style={styles.buildRowText}>🧩 Build a prompt from options</Text>
          <Text style={styles.buildRowChevron}>▸</Text>
        </Pressable>

        <Pressable
          style={styles.buildRow}
          onPress={() => setSessionsOpen(true)}
        >
          <Text style={styles.buildRowText}>
            {sessions.length > 0 ? `🗂 Sessions (${sessions.length})` : '🗂 Sessions'}
          </Text>
          <Text style={styles.buildRowChevron}>▸</Text>
        </Pressable>

        <View style={styles.promptActions}>
          <Pressable style={styles.pillButton} onPress={surpriseMe}>
            <Text style={styles.pillButtonText}>🎲 Surprise me</Text>
          </Pressable>
          {prompt.trim().length >= 3 && (
            <Pressable
              style={[
                styles.pillButton,
                favorites.includes(prompt.trim()) && styles.pillButtonSaved,
              ]}
              onPress={toggleFavorite}
            >
              <Text
                style={[
                  styles.pillButtonText,
                  favorites.includes(prompt.trim()) && styles.pillButtonTextSaved,
                ]}
              >
                {favorites.includes(prompt.trim()) ? '★ Saved' : '☆ Save prompt'}
              </Text>
            </Pressable>
          )}
        </View>

        {/* The engine chips used to sit open above More options, which made the
            top of Generate read like a settings page. The current engine stays
            visible in one row; the chips open on tap. */}
        {providers.length > 0 ? (
          <>
            <Pressable
              style={[styles.moreToggle, styles.engineToggle]}
              onPress={() => setEngineOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: engineOpen }}
              accessibilityLabel={`AI Engine: ${selectedProvider ? selectedProvider.name : 'default'}`}
            >
              <View style={styles.moreToggleText}>
                <Text style={styles.moreToggleTitle}>AI Engine</Text>
                <Text style={styles.moreSummary} numberOfLines={1}>
                  {selectedProvider ? selectedProvider.name : 'Default'}
                </Text>
              </View>
              <Text style={styles.moreChevron}>{engineOpen ? '\u25BE' : '\u25B8'}</Text>
            </Pressable>
            {engineOpen && (
              <View style={styles.engineBody}>
          <View style={[styles.presets, styles.engineChips]}>
            {providers.map((provider) => {
              const usable = isUsable(provider);
              return (
                <Pressable
                  key={provider.id}
                  onPress={() => {
                    if (!usable) {
                      // A locked engine explains itself instead of eating the
                      // tap. The selected engine is unchanged and the saved
                      // preference is left alone - this is help, not a
                      // silent downgrade.
                      setByokHelpVisible(true);
                      return;
                    }
                    setProviderId(provider.id);
                    // A deliberate tap answers any earlier "we used the free
                    // engine instead" note, and is remembered for next time.
                    setEngineNotice(null);
                    saveEnginePreference(provider.id);
                  }}
                  style={[
                    styles.presetChip,
                    providerId === provider.id && styles.presetChipActive,
                    !usable && styles.presetChipDisabled,
                  ]}
                  accessibilityLabel={
                    usable
                      ? `Use ${provider.name} engine`
                      : `${provider.name} engine needs your own key - tap to see how`
                  }
                >
                  <Text
                    style={[
                      styles.presetText,
                      providerId === provider.id && styles.presetTextActive,
                      !usable && styles.presetTextDisabled,
                    ]}
                  >
                    {provider.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
                {selectedProvider && (
                  <Text style={styles.providerHint}>{selectedProvider.description}</Text>
                )}
                {providers.some((p) => !isUsable(p)) && (
                  <Text style={styles.engineHint}>
                    Greyed engines need your own key - tap one to see how.
                  </Text>
                )}
              </View>
            )}
          </>
        ) : providersError ? (
          <View style={styles.engineErrorCard}>
            <Text style={styles.engineErrorTitle}>
              {providersError.offline ? 'No internet connection' : 'Could not load the engines'}
            </Text>
            <Text style={styles.engineErrorText}>
              {providersError.offline
                ? 'Check your Wi-Fi or turn off airplane mode.'
                : 'The server had a problem - try again in a moment.'}
            </Text>
            <Pressable
              style={[styles.engineRetryButton, providersBusy && styles.saveButtonBusy]}
              onPress={loadProviders}
              disabled={providersBusy}
            >
              {providersBusy ? (
                <ActivityIndicator color={colors.bg} />
              ) : (
                <Text style={styles.engineRetryText}>Retry</Text>
              )}
            </Pressable>
          </View>
        ) : null}
        {providers.length > 0 && engineNotice && (
          <Text style={styles.engineNotice}>{engineNotice}</Text>
        )}

        {/* Size, Avoid and Seed used to push the action below the fold, so
            on a phone they stay behind one collapsed row. On a wide desktop
            browser they are always open in the side panel beside the prompt. */}
        {!isDesktop && (
          <Pressable
            style={styles.moreToggle}
            onPress={() => setMoreOpen((open) => !open)}
          >
            <View style={styles.moreToggleText}>
              <Text style={styles.moreToggleTitle}>More options</Text>
              {!moreOpen && (
                <Text style={styles.moreSummary} numberOfLines={1}>
                  {moreSummary}
                </Text>
              )}
            </View>
            <Text style={styles.moreChevron}>{moreOpen ? '\u25BE' : '\u25B8'}</Text>
          </Pressable>
        )}

        {!isDesktop && moreOpen && (
          <View style={styles.moreBody}>{moreOptionsContent}</View>
        )}

        {error !== null && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {queueOffer !== null && (
          <View style={styles.queueOfferCard}>
            <Text style={styles.queueOfferTitle}>This request was not sent</Text>
            <Text style={styles.queueOfferText}>
              The backend is unreachable, so nothing was generated. Keep the prompt
              queued and FrogPaper will generate it the next time the backend answers -
              it stays on this phone, no account needed.
            </Text>
            <Pressable style={styles.queueOfferButton} onPress={keepQueued}>
              <Text style={styles.queueOfferButtonText}>Keep it queued</Text>
            </Pressable>
          </View>
        )}

        {queue.length > 0 && (
          <View style={styles.queueCard}>
            <Text style={styles.queueCardTitle}>
              {queue.length} waiting to generate
            </Text>
            <Text style={styles.queueCardText}>
              Saved on this phone. Queued prompts only run while the app is open, one at a
              time. The oldest is dropped when the queue is full ({MAX_QUEUE}).
            </Text>
            {queue.map((entry) => (
              <View key={entry.id} style={styles.queueRow}>
                <View style={styles.queueRowBody}>
                  <Text style={styles.queueRowPrompt} numberOfLines={2}>
                    {entry.prompt}
                  </Text>
                  <Text style={styles.queueRowMeta}>
                    {entry.failed ? 'Refused - tap Run queued to retry · ' : ''}
                    {entry.width}x{entry.height}
                  </Text>
                </View>
                <Pressable
                  style={styles.queueRemove}
                  onPress={() => removeQueued(entry.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove queued request: ${entry.prompt}`}
                >
                  <Text style={styles.queueRemoveText}>✕</Text>
                </Pressable>
              </View>
            ))}
            <Pressable
              style={[styles.queueButton, queueBusy && styles.saveButtonBusy]}
              onPress={runQueued}
              disabled={queueBusy}
            >
              {queueBusy ? (
                <ActivityIndicator color={colors.bg} />
              ) : (
                <Text style={styles.queueButtonText}>Run queued</Text>
              )}
            </Pressable>
            {queueBusy && (
              <Pressable style={styles.queueStopButton} onPress={stopQueued}>
                <Text style={styles.queueStopText}>Stop after this one</Text>
              </Pressable>
            )}
          </View>
        )}

        {queueNotice !== null && (
          <Text
            style={[
              styles.saveNotice,
              queueNotice.kind === 'error' && styles.saveNoticeError,
            ]}
          >
            {queueNotice.text}
          </Text>
        )}

        {result && (
          <View style={styles.resultCard}>
            <WallpaperImage
              filename={result.filename}
              style={[
                styles.resultImage,
                // Match the box to the wallpaper's own shape so cover shows
                // the whole image - no crop, no letterbox bars.
                {
                  aspectRatio:
                    result.width && result.height
                      ? result.width / result.height
                      : 1080 / 1920,
                },
              ]}
              resizeMode="cover"
            />
            <Text style={styles.resultMeta}>
              {result.filename}  |  {result.width}x{result.height}
            </Text>
            {result.provider_fallback_from && (
              <ProviderFallbackNotice
                providerId={result.provider_fallback_from}
                reason={result.fallback_reason}
              />
            )}
            {saveNotice !== null && (
              <Text
                style={[
                  styles.saveNotice,
                  saveNotice.kind === 'error' && styles.saveNoticeError,
                ]}
              >
                {saveNotice.text}
              </Text>
            )}
            {/* One clear next step: set it as wallpaper (or save it, if this
                phone cannot set wallpapers). Saving, making another and
                opening the gallery are quieter actions underneath. */}
            <View style={styles.resultActions}>
              {capabilities.canSetWallpaper ? (
                <Pressable
                  style={[
                    styles.resultActionPrimary,
                    styles.resultActionWide,
                    (saving || wallpaperBusy) && styles.saveButtonBusy,
                  ]}
                  onPress={setResultAsWallpaper}
                  disabled={saving || wallpaperBusy}
                  accessibilityRole="button"
                >
                  {wallpaperBusy ? (
                    <ActivityIndicator color={colors.bg} />
                  ) : (
                    <Text style={styles.resultActionPrimaryText}>Set as wallpaper</Text>
                  )}
                </Pressable>
              ) : (
                <Pressable
                  style={[
                    styles.resultActionPrimary,
                    styles.resultActionWide,
                    (saving || wallpaperBusy) && styles.saveButtonBusy,
                  ]}
                  onPress={saveResult}
                  disabled={saving || wallpaperBusy}
                  accessibilityRole="button"
                >
                  {saving ? (
                    <ActivityIndicator color={colors.bg} />
                  ) : (
                    <Text style={styles.resultActionPrimaryText}>Save to device</Text>
                  )}
                </Pressable>
              )}
              {capabilities.canSetWallpaper && (
                <Pressable
                  style={[
                    styles.resultAction,
                    (saving || wallpaperBusy) && styles.saveButtonBusy,
                  ]}
                  onPress={saveResult}
                  disabled={saving || wallpaperBusy}
                  accessibilityRole="button"
                >
                  {saving ? (
                    <ActivityIndicator color={colors.accent} />
                  ) : (
                    <Text style={styles.resultActionText}>Save to device</Text>
                  )}
                </Pressable>
              )}
              <Pressable
                style={styles.resultAction}
                onPress={() => generate()}
                disabled={loading}
                accessibilityRole="button"
              >
                <Text style={styles.resultActionText}>Generate again</Text>
              </Pressable>
            </View>
            <Pressable
              style={styles.resultGalleryLink}
              onPress={() => navigation.navigate('Gallery')}
              accessibilityRole="button"
            >
              <Text style={styles.resultGalleryLinkText}>Open gallery {'\u25B8'}</Text>
            </Pressable>
          </View>
        )}

        {/* Prompt browsing sits at the very bottom of the scroll: the inputs,
            the engines and the action (now pinned) all come first, so nothing
            has to be scrolled past to start a generation. */}
        {favorites.length > 0 && (
          <View style={styles.ideasBlock}>
            <Text style={styles.sectionLabel}>★ Favorite prompts</Text>
            {favorites.map((text) => (
              <View key={text} style={styles.favChip}>
                <Pressable
                  style={styles.favChipMain}
                  onPress={() => setPrompt(text)}
                  accessibilityRole="button"
                  accessibilityLabel={`Use saved prompt: ${text}`}
                >
                  <Text style={styles.ideaText} numberOfLines={1}>
                    {text}
                  </Text>
                </Pressable>
                <Pressable
                  hitSlop={8}
                  style={styles.favChipDelete}
                  onPress={() => removeFavorite(text)}
                  accessibilityRole="button"
                  accessibilityLabel="Remove saved prompt"
                >
                  <Text style={styles.favChipDeleteText}>✕</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {recent.length > 0 && (
          <View style={styles.ideasBlock}>
            <Text style={styles.sectionLabel}>Recent prompts</Text>
            {recent.map((item) => (
              <Pressable
                key={`${item.used_at}-${item.prompt.slice(0, 12)}`}
                onPress={() => reusePrompt(item)}
                style={styles.ideaChip}
              >
                <Text style={styles.ideaText} numberOfLines={1}>
                  {item.prompt}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* Collapsed by default: 20 full-width chips are a lot of scrolling,
            and they sit below the action, so they only cost a tap to open. */}
        <View style={styles.ideasBlock}>
          <Pressable
            style={styles.ideasToggle}
            onPress={() => setIdeasOpen((open) => !open)}
          >
            <Text style={styles.ideasToggleText}>
              Need inspiration? · {IDEAS.length} ideas
            </Text>
            <Text style={styles.ideasChevron}>{ideasOpen ? '▾' : '▸'}</Text>
          </Pressable>
          {ideasOpen &&
            IDEAS.map((idea) => (
              <Pressable key={idea} onPress={() => setPrompt(idea)} style={styles.ideaChip}>
                <Text style={styles.ideaText}>{idea}</Text>
              </Pressable>
            ))}
        </View>
        </View>
        {isDesktop && (
          <View
            style={[
              styles.sidePanel,
              width < 1200 && styles.sidePanelMedium,
              width < 900 && styles.sidePanelNarrow,
            ]}
          >
            <Text style={styles.sidePanelTitle}>More options</Text>
            {moreOptionsContent}
          </View>
        )}
        </View>
      </ScrollView>

      {/* Pinned to the bottom of the screen (a sibling of the scroll view, so
          the layout keeps the action visible without absolute positioning).
          The scroll content reserves this bar's measured height as padding. */}
      <View
        style={[styles.actionBar, { paddingBottom: insets.bottom + spacing.sm }]}
        onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
      >
        <Hoverable
          hoverStyle={styles.generateButtonHover}
          style={[styles.generateButton, loading && styles.generateButtonDisabled]}
          onPress={() => generate()}
          disabled={loading}
          accessibilityRole="button"
        >
          {loading ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={colors.bg} />
              <Text style={styles.generateButtonText}>{`Painting\u2026 ${elapsed}s`}</Text>
            </View>
          ) : (
            <Text style={styles.generateButtonText}>Generate wallpaper</Text>
          )}
        </Hoverable>

        {loading && (
          <View style={styles.loadingRow}>
            <Text style={styles.loadingHint}>
              This can take up to a minute. Keep the app open.
            </Text>
            <Pressable style={styles.cancelButton} onPress={cancelGeneration}>
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* The BYOK help sheet is opened from a locked engine chip. "Open
          Settings" closes the sheet and lands on Settings with the Optional
          AI keys card already expanded, so the user does not have to hunt
          for the right card after the help text told them where to paste. */}
      <ByokHelpModal
        visible={byokHelpVisible}
        onClose={() => setByokHelpVisible(false)}
        onOpenSettings={() => {
          setByokHelpVisible(false);
          navigation.navigate('Settings', { openCard: 'keys' });
        }}
      />

      <SessionSheet
        visible={sessionsOpen}
        onClose={() => setSessionsOpen(false)}
        sessions={sessions}
        nameHint={defaultSessionName({ prompt: prompt.trim() })}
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
  },
  contentDesktop: {
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
  },
  page: {},
  pageDesktop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
  },
  mainColumn: {},
  mainColumnDesktop: {
    flex: 1,
    minWidth: 0,
  },
  sidePanel: {
    width: 340,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  sidePanelMedium: {
    width: 280,
  },
  sidePanelNarrow: {
    width: 200,
  },
  sidePanelTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    marginBottom: spacing.md,
  },
  inputMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  shortcutHint: {
    color: colors.muted,
    fontSize: 12,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: spacing.sm,
  },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 16,
    minHeight: 110,
    padding: spacing.md,
    textAlignVertical: 'top',
  },
  charCount: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'right',
    marginLeft: 'auto',
  },
  // Entry point to the Build screen: a full-width outlined row using the
  // control fill so the shape stays visible on the dark background.
  buildRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    marginTop: spacing.sm,
  },
  buildRowText: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
  },
  buildRowChevron: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
  promptActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  pillButton: {
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.cardAlt,
  },
  pillButtonSaved: {
    backgroundColor: colors.accentDim,
  },
  pillButtonText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
  pillButtonTextSaved: {
    color: colors.bg,
  },
  negativeInput: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    padding: spacing.md,
  },
  negativeHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  negativeNotice: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  quickNegativesLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  quickNegatives: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  presetNotice: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    marginTop: spacing.sm,
  },
  smartRow: {
    flexDirection: 'row',
    marginTop: -spacing.sm,
    marginBottom: spacing.xs,
  },
  smartAdds: {
    color: colors.muted,
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: -spacing.sm,
    marginBottom: spacing.lg,
  },
  presets: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  presetChip: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.cardAlt,
  },
  presetChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  presetText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '600',
  },
  presetTextActive: {
    color: colors.bg,
  },
  presetChipDisabled: {
    opacity: 0.5,
  },
  presetTextDisabled: {
    color: colors.muted,
  },
  providerHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
    lineHeight: 18,
  },
  // "Your saved engine needs a key - using X instead" sits right under the
  // chips, in the same warning tone the engine error card uses.
  engineNotice: {
    color: colors.warn,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
  // Quiet one-liner naming the locked-chip behaviour. Sits between the
  // engineNotice and the provider description, so it never competes with a
  // real warning.
  engineHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
  engineErrorCard: {
    backgroundColor: colors.card,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  engineErrorTitle: {
    color: colors.warn,
    fontSize: 15,
    fontWeight: '700',
  },
  engineErrorText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
  engineRetryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  engineRetryText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  ideasBlock: {
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  ideasToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  ideasToggleText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  ideasChevron: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
    marginLeft: spacing.sm,
  },
  ideaChip: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  ideaText: {
    color: colors.muted,
    fontSize: 14,
  },
  favChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    marginTop: spacing.sm,
  },
  favChipMain: {
    flex: 1,
    padding: spacing.md,
  },
  favChipDelete: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  favChipDeleteText: {
    color: colors.danger,
    fontSize: 16,
    fontWeight: '700',
  },
  seedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  seedInput: {
    flex: 1,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    padding: spacing.md,
  },
  seedChipButton: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  seedChipText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  seedHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  // Collapsible "More options" row (Size / Avoid / Seed). Uses the control
  // fill + border pair so the shape stays visible on the dark background.
  moreToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
  },
  moreToggleText: {
    flex: 1,
    marginRight: spacing.sm,
  },
  moreToggleTitle: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
  },
  moreSummary: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  moreChevron: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
  moreBody: {
    marginTop: spacing.lg,
  },
  // AI Engine row: one folded row that names the current engine, with the
  // chips and hints opening inside engineBody when tapped.
  engineToggle: {
    marginBottom: spacing.md,
  },
  engineBody: {
    marginBottom: spacing.sm,
  },
  engineChips: {
    marginBottom: spacing.sm,
  },
  generateButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  generateButtonHover: {
    opacity: 0.92,
  },
  generateButtonDisabled: {
    opacity: 0.6,
  },
  generateButtonText: {
    color: colors.bg,
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  // Spinner + "Painting... 12s" shown inside the Generate button while it runs.
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  // Pinned bottom action bar.
  actionBar: {
    backgroundColor: colors.bg,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  loadingHint: {
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
  },
  cancelButton: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    backgroundColor: colors.cardAlt,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cancelButtonText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  errorCard: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
  },
  queueOfferCard: {
    backgroundColor: colors.card,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  queueOfferTitle: {
    color: colors.warn,
    fontSize: 15,
    fontWeight: '700',
  },
  queueOfferText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
  queueOfferButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  queueOfferButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  queueCard: {
    backgroundColor: colors.card,
    borderColor: colors.accentDim,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  queueCardTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  queueCardText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.xs,
  },
  queueButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  queueButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  queueRowBody: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  queueRowPrompt: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },
  queueRowMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  queueRemove: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  queueRemoveText: {
    color: colors.muted,
    fontSize: 16,
    fontWeight: '700',
  },
  queueStopButton: {
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: spacing.xs,
  },
  queueStopText: {
    color: colors.warn,
    fontSize: 13,
    fontWeight: '700',
  },
  resultCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  resultImage: {
    width: '100%',
    // A phone-shaped wallpaper stretched across a desktop window becomes a
    // giant blurry strip - cap the preview so it stays phone-sized everywhere.
    // Height comes from aspectRatio (set per-result), not a fixed pixel value.
    maxWidth: 440,
    alignSelf: 'center',
    borderRadius: radii.md,
    backgroundColor: colors.cardAlt,
  },
  resultMeta: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.sm,
  },
  saveNotice: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
    marginTop: spacing.sm,
  },
  saveNoticeError: {
    color: colors.danger,
    fontWeight: '500',
  },
  saveButtonBusy: {
    opacity: 0.7,
  },
  resultActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  // Four actions next to each other, wrapping two per row on a phone width.
  // Save keeps the accent fill (primary), the rest use the control fill +
  // border pair with a light, centred label.
  resultActionPrimary: {
    flexGrow: 1,
    flexBasis: '45%',
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The primary result action spans the full card width on its own line.
  resultActionWide: {
    flexBasis: '100%',
  },
  resultActionPrimaryText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  resultAction: {
    flexGrow: 1,
    flexBasis: '45%',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultActionText: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  // "Open gallery" as a quiet text link under the action buttons.
  resultGalleryLink: {
    alignSelf: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  resultGalleryLinkText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
}));
