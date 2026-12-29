// Settings - backend connection info, provider details, about, diagnostics.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import api, {
  discoverBaseUrl,
  getBaseUrl,
  getCustomServerUrl,
  setCustomServerUrl,
  getAccessKey,
  setAccessKey,
  getGeminiKey,
  setGeminiKey,
  getHfToken,
  setHfToken,
  getReplicateToken,
  setReplicateToken,
  getByokSnapshot,
} from '../services/api';
import {
  forceTestCrash,
  getEffectiveDsn,
  getRuntimeDsn,
  getRuntimeEnvironment,
  isInitialized,
  reinitSentry,
  sendTestEvent,
  setRuntimeDsn,
  setRuntimeEnvironment,
} from '../services/sentry';
import * as Clipboard from 'expo-clipboard';
import {
  clearErrors as clearErrorLog,
  describeErrorEntry,
  errorCount as errorLogCount,
  listErrors as listErrorLog,
  recordError,
} from '../services/errorLog';
import Constants from 'expo-constants';
import { describeBackupAge, lastBackupAt, markBackupDone, restoreBackupImages } from '../services/backupFormat';
import { exportGalleryBackup, pickGalleryBackup } from '../services/galleryBackup';
import { resetWelcome } from '../services/firstRun';
import { RELEASES_URL, runningVersion } from '../services/updateCheck';
import { refreshUpdateIfStale } from '../services/updateState';
import { apkInstallSupported, installUpdate } from '../services/apkUpdate';
import {
  canPromptInstall,
  isStandalone,
  promptInstall,
  subscribePwaInstall,
} from '../services/pwaInstall';
import { colors, layout, radii, spacing, themedStyles, useTheme } from '../theme';

// One source of truth: app.json's version. The About summary used to be a
// hardcoded string, which sat at 1.9.39 for several releases after the app had
// moved on - reading it here means it cannot drift again.
const APP_VERSION =
  (Constants.expoConfig && Constants.expoConfig.version) || 'unknown';
import {
  changeNow as runWallpaperChangeNow,
  loadRotation,
  setFrequency,
  setSource,
} from '../services/wallpaperRotation';
import { readLastChange } from '../services/rotationHistory';
import { capabilities } from '../services/deviceMedia';
import { providerLabel } from '../services/providerInfo';
import { favoriteImageCount } from '../services/imageFavorites';
import {
  FOLDER,
  chooseSaveFolder,
  getSaveTarget,
  usePhoneGallery,
} from '../services/saveTarget';
import { clearCache, getCacheStats } from '../services/imageCache';
import { clearQueue, listQueue } from '../services/generationQueue';
import {
  PHONE,
  SERVER,
  getGallerySource,
  setGallerySource,
} from '../services/gallerySource';
import {
  describeImport,
  importFromFolder,
  localImageCount,
  getLocalGalleryStats,
} from '../services/localGallery';
import { getThumbnailStats, clearThumbnails } from '../services/thumbnails';
import ByokHelpModal from '../components/ByokHelpModal';
import BuilderGuide from '../components/BuilderGuide';

function formatMegabytes(bytes) {
  return `${((bytes || 0) / (1024 * 1024)).toFixed(1)} MB`;
}

// Short label for the rotation record's source, in the same plain English
// the rest of the card uses. Engine labels come from providerInfo so the
// wording cannot drift from DetailScreen's "Made with" row or
// ProviderFallbackNotice.
const SOURCE_LABELS = {
  surprise: 'Surprise me',
  favorites: 'My favourites',
  gallery: 'Random from gallery',
};
function sourceLabel(source) {
  return SOURCE_LABELS[source] || source;
}

// One-line summary of the persisted last-change record. Empty when no
// automatic change has happened yet so the row can render the quiet
// fallback instead of a half-built sentence.
function describeLastChange(record) {
  if (!record) {
    return null;
  }
  let when;
  try {
    when = new Date(record.at).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch (err) {
    when = 'unknown time';
  }
  const engine = providerLabel(record.engine);
  const source = sourceLabel(record.source);
  const outcome = record.ok ? 'succeeded' : 'failed';
  const parts = [when, source, outcome];
  if (engine) {
    parts.splice(2, 0, `engine: ${engine}`);
  }
  return parts.join(' - ');
}

// One collapsible Settings card: a tappable header (uppercase label, one-line
// summary, chevron) and a body that is unmounted while collapsed, so the
// screen really is short when you are just scanning it.
function SettingsCard({ title, summary, summaryDotStyle, open, onPress, children }) {
  return (
    <View style={styles.card}>
      <Pressable
        style={styles.cardHeader}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.cardHeaderText}>
          <Text style={[styles.sectionLabel, styles.cardTitle]}>{title}</Text>
          <View style={styles.cardSummaryRow}>
            {summaryDotStyle ? (
              <View style={[styles.dot, styles.dotSmall, summaryDotStyle]} />
            ) : null}
            <Text style={styles.cardSummary} numberOfLines={1}>
              {summary}
            </Text>
          </View>
        </View>
        <Text style={styles.chevron}>{open ? '\u25BE' : '\u25B8'}</Text>
      </Pressable>
      {open ? <View style={styles.cardBody}>{children}</View> : null}
    </View>
  );
}

export default function SettingsScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  const { id: themeId, label: themeLabel, themes, setTheme } = useTheme();
  const navigation = useNavigation();
  // The Build-screen guide, opened from the Help card below.
  const [guideVisible, setGuideVisible] = useState(false);
  const insets = useSafeAreaInsets();
  // Kept separate from the big settings state object: the error log is
  // read-mostly and its failures must never disturb the rest of the screen.
  const [errorLog, setErrorLog] = useState({ count: 0, entries: [], show: false });

  // The update check is manual here (Home checks quietly once a day). Force a
  // fresh lookup and remember the answer so Home's dot stays in sync.
  const [updateState, setUpdateState] = useState({ state: 'idle', checking: false });

  const runUpdateCheck = useCallback(async () => {
    setUpdateState({ state: 'idle', checking: true });
    const result = await refreshUpdateIfStale({ maxAgeMs: 0 });
    setUpdateState({ ...result, checking: false });
  }, []);

  // In-app install (Android): download the release APK, verify it, hand it to
  // the package installer. Anything that cannot go through that path - no APK
  // asset, non-Android, a failed download - falls back to the release page.
  const [updateInstall, setUpdateInstall] = useState(null); // null | 'download' | 'install' | { message }
  const runUpdateInstall = useCallback(async () => {
    const fallbackToPage = () => {
      const url = updateState.url || RELEASES_URL;
      Linking.openURL(url).catch(() => {});
    };
    if (!apkInstallSupported() || !updateState.apkUrl) {
      fallbackToPage();
      return;
    }
    setUpdateInstall('download');
    const result = await installUpdate(updateState, {
      onPhase: (phase) => setUpdateInstall(phase),
    });
    if (result.ok) {
      // The installer is on screen now; whatever happens there is Android's
      // business - coming back shows the new version (or the same one).
      setUpdateInstall(null);
      return;
    }
    setUpdateInstall(null);
    if (result.fallback) {
      fallbackToPage();
      return;
    }
    setUpdateInstall({ message: result.message });
  }, [updateState]);

  // ---- Engine status (which AI engines are ready right now) ---------------
  const [engines, setEngines] = useState({ loading: true, active: null, list: [], error: null });

  const refreshEngines = useCallback(async () => {
    try {
      const response = await api.providers();
      setEngines({
        loading: false,
        active: response.active || null,
        list: response.providers || [],
        error: null,
      });
    } catch (err) {
      setEngines({
        loading: false,
        active: null,
        list: [],
        error: (err && err.message) || 'Could not reach the backend.',
      });
    }
  }, []);

  const refreshErrorLog = useCallback(async () => {
    try {
      const count = await errorLogCount();
      setErrorLog((prev) => ({ ...prev, count }));
    } catch (error) {
      // ignore
    }
  }, []);

  const toggleErrorLog = useCallback(async () => {
    if (errorLog.show) {
      setErrorLog((prev) => ({ ...prev, show: false }));
      return;
    }
    try {
      const entries = await listErrorLog();
      setErrorLog((prev) => ({ ...prev, entries, show: true }));
    } catch (error) {
      // ignore
    }
  }, [errorLog.show]);

  const copyErrorLog = useCallback(async () => {
    try {
      const entries = await listErrorLog();
      const text = entries.length
        ? entries.map((entry) => describeErrorEntry(entry)).join('\n\n')
        : 'No errors recorded.';
      await Clipboard.setStringAsync(text);
      setErrorLog((prev) => ({ ...prev, entries, show: true }));
    } catch (error) {
      // ignore
    }
  }, []);

  const confirmClearErrorLog = useCallback(() => {
    Alert.alert(
      'Clear the error log?',
      Platform.OS === 'web'
        ? 'This removes the recorded errors from this browser. It cannot be undone.'
        : 'This removes the recorded errors from this phone. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await clearErrorLog();
            setErrorLog({ count: 0, entries: [], show: false });
          },
        },
      ]
    );
  }, []);

  const showWelcomeAgain = useCallback(async () => {
    await resetWelcome();
    Alert.alert('Welcome guide', 'It will appear the next time you open FrogPaper.');
  }, []);

  const recordTestError = useCallback(async () => {
    await recordError(new Error('Test error recorded from Settings'), 'test');
    await refreshErrorLog();
  }, [refreshErrorLog]);

  const [state, setState] = useState({
    loading: true,
    health: null,
    providers: [],
    error: null,
    customUrl: '',
    accessKey: '',
    // BYOK keys - local-only, sent as headers on generate requests.
    // These hold whatever the user has typed (so they can edit before
    // tapping Save), not necessarily the saved value.
    userGeminiKey: '',
    userHfToken: '',
    userReplicateToken: '',
    // BYOK status row: which keys are currently saved (true/false per provider).
    byokStatus: { gemini: false, huggingface: false, replicate: false },
    // Last key-save result, shown in the card itself so "did that save?"
    // never depends on catching a disappearing alert.
    byokNotice: null,
    // Help modal visibility (opened from "How do I get API keys?" button).
    byokHelpVisible: false,
    sentryDsn: '',
    sentryEnv: '',
    sentryStatus: 'not initialized',
    sentryEffectiveDsn: '',
    diagnosticsRevealed: true,
    crashTapCount: 0,
    testEventFeedback: '',
    testEventTime: null, byokHelpVisible: false,
  });

  // Which BYOK field the owner has typed into since the last successful save.
  // The three inputs hold drafts, not the stored values, so a refresh that
  // lands while a key is being typed must never overwrite it.
  const byokEdited = useRef({ gemini: false, huggingface: false, replicate: false });

  // Applies a fresh settings snapshot but keeps any draft the owner is in the
  // middle of typing. The backend probe in refresh() can take 10-70 s on a
  // cold or unreachable server - long enough that the old code wiped a key
  // out of the input box while it was being entered.
  const applyRefreshedState = useCallback((next) => {
    setState((prev) => ({
      ...next,
      userGeminiKey: byokEdited.current.gemini ? prev.userGeminiKey : next.userGeminiKey,
      userHfToken: byokEdited.current.huggingface ? prev.userHfToken : next.userHfToken,
      userReplicateToken: byokEdited.current.replicate
        ? prev.userReplicateToken
        : next.userReplicateToken,
      // The notice describes the last save, not the connection check.
      byokNotice: prev.byokNotice,
    }));
  }, []);

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      await discoverBaseUrl();
      const [
        health,
        providersResponse,
        accessKeyValue,
        runtimeDsn,
        runtimeEnv,
        geminiKey,
        hfToken,
        replicateToken,
      ] = await Promise.all([
        api.health(),
        api.providers(),
        getAccessKey(),
        getRuntimeDsn(),
        getRuntimeEnvironment(),
        getGeminiKey(),
        getHfToken(),
        getReplicateToken(),
      ]);
      const customUrl = await getCustomServerUrl();
      const byok = getByokSnapshot();
      applyRefreshedState({
        loading: false,
        health,
        providers: providersResponse.providers || [],
        error: null,
        customUrl: customUrl || '',
        accessKey: accessKeyValue || '',
        userGeminiKey: geminiKey || '',
        userHfToken: hfToken || '',
        userReplicateToken: replicateToken || '',
        byokStatus: {
          gemini: !!byok.gemini,
          huggingface: !!byok.huggingface,
          replicate: !!byok.replicate,
        },
        sentryDsn: runtimeDsn || '',
        sentryEnv: runtimeEnv || '',
        sentryStatus: isInitialized() ? 'initialized' : 'not initialized',
        sentryEffectiveDsn: getEffectiveDsn() || '(no DSN)',
        diagnosticsRevealed: true,
        crashTapCount: 0,
        testEventFeedback: '',
        testEventTime: null, byokHelpVisible: false,
      });
    } catch (err) {
      const customUrl = await getCustomServerUrl();
      const accessKeyValue = await getAccessKey();
      const runtimeDsn = await getRuntimeDsn();
      const runtimeEnv = await getRuntimeEnvironment();
      const geminiKey = await getGeminiKey();
      const hfToken = await getHfToken();
      const replicateToken = await getReplicateToken();
      const byok = getByokSnapshot();
      applyRefreshedState({
        loading: false,
        health: null,
        providers: [],
        error: err.message || 'Backend unreachable',
        customUrl: customUrl || '',
        accessKey: accessKeyValue || '',
        userGeminiKey: geminiKey || '',
        userHfToken: hfToken || '',
        userReplicateToken: replicateToken || '',
        byokStatus: {
          gemini: !!byok.gemini,
          huggingface: !!byok.huggingface,
          replicate: !!byok.replicate,
        },
        sentryDsn: runtimeDsn || '',
        sentryEnv: runtimeEnv || '',
        sentryStatus: isInitialized() ? 'initialized' : 'not initialized',
        sentryEffectiveDsn: getEffectiveDsn() || '(no DSN)',
        diagnosticsRevealed: true,
        crashTapCount: 0,
        testEventFeedback: '',
        testEventTime: null, byokHelpVisible: false,
      });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // ---- Wallpaper rotation (off / every open / once a day) ----------------
  // One merged preference (services/wallpaperRotation.js) replaces the old
  // "daily wallpaper" switch and "shuffle on app open" switch.
  const [rotationState, setRotationState] = useState({
    frequency: 'off',
    source: 'surprise',
    favorites: 0,
    ready: false,
  });
  const [rotating, setRotating] = useState(false);
  const [rotationNotice, setRotationNotice] = useState(null);
  // The persisted last-automatic-change record. Null until the first read
  // finishes; once read it survives a restart so the owner can see what the
  // 7 a.m. run did at lunch. Read on focus so a fresh run done while the
  // card was open is reflected without leaving Settings.
  const [lastChange, setLastChange] = useState(null);

  const refreshRotation = useCallback(async () => {
    try {
      const [rotation, favorites, last] = await Promise.all([
        loadRotation(),
        favoriteImageCount(),
        readLastChange(),
      ]);
      setRotationState({
        frequency: rotation.frequency,
        source: rotation.source,
        favorites,
        ready: true,
      });
      setLastChange(last);
    } catch (err) {
      setRotationState((prev) => ({ ...prev, ready: true })); // never block Settings
    }
  }, []);

  // Re-read on focus: the user may have just starred a picture in the gallery,
  // which changes the "My favourites" rotation hint.
  useFocusEffect(
    useCallback(() => {
      refreshErrorLog();
      refreshRotation();
      refreshEngines();
      return () => {};
    }, [refreshRotation, refreshEngines])
  );

  const chooseFrequency = async (frequency) => {
    setRotationState((prev) => ({ ...prev, frequency }));
    await setFrequency(frequency);
  };

  const chooseRotationSource = async (source) => {
    setRotationState((prev) => ({ ...prev, source }));
    const updated = await setSource(source);
    setRotationState((prev) => ({ ...prev, source: updated.source }));
  };

  const changeWallpaperNow = async () => {
    if (rotating) {
      return;
    }
    setRotating(true);
    setRotationNotice(null);
    const result = await runWallpaperChangeNow();
    setRotationNotice({ kind: result.ok ? 'ok' : 'error', text: result.message });
    setRotating(false);
  };

  // ---- Shortcuts card is gone -------------------------------------------
  // Browse gallery and New wallpaper now are back on Home; Prompt history is
  // rendered as a plain Settings entry (Pressable card with a ▸ chevron)
  // that opens the History screen. Community chat is a bottom tab.

  // ---- Save location (phone gallery or an SD-card folder) -----------------
  // Only Android can pick a folder (Storage Access Framework); read the stored
  // choice on every platform so the row always shows where saves land.
  const [saveTarget, setSaveTarget] = useState({
    target: 'gallery',
    folderName: null,
  });

  useEffect(() => {
    getSaveTarget()
      .then((chosen) => setSaveTarget({ target: chosen.target, folderName: chosen.folderName }))
      .catch(() => {}); // preference is optional - never block Settings
  }, []);

  const chooseFolder = async () => {
    try {
      const result = await chooseSaveFolder();
      if (result.cancelled) {
        return; // user backed out of the picker - keep the current target
      }
      setSaveTarget({ target: FOLDER, folderName: result.name });
    } catch (err) {
      Alert.alert(
        'Could not use that folder',
        err.message || 'Android did not grant access to the folder. Try again.'
      );
    }
  };

  const resetToGallery = async () => {
    await usePhoneGallery();
    setSaveTarget({ target: 'gallery', folderName: null });
  };

  // ---- Gallery source (the phone's own store, or the server list) ---------
  const [gallerySource, setGallerySourceState] = useState(PHONE);
  const [galleryCount, setGalleryCount] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState(null);
  const [lastBackupLabel, setLastBackupLabel] = useState('…');
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState(null);

  const refreshGallerySource = useCallback(async () => {
    try {
      const [source, count, lastBackup] = await Promise.all([
        getGallerySource(),
        localImageCount(),
        lastBackupAt(),
      ]);
      setGallerySourceState(source);
      setGalleryCount(count);
      setLastBackupLabel(describeBackupAge(lastBackup));
    } catch (err) {
      // informational - never block Settings
    }
  }, []);

  useEffect(() => {
    refreshGallerySource();
  }, [refreshGallerySource]);

  const chooseGallerySource = async (next) => {
    setGallerySourceState(next);
    setImportNotice(null);
    const saved = await setGallerySource(next);
    setGallerySourceState(saved);
    await refreshGallerySource();
  };

  const importNow = async () => {
    if (importing) {
      return;
    }
    setImporting(true);
    setImportNotice(null);
    const result = await importFromFolder({ max: 40 });
    setImportNotice({ kind: result.ok ? 'ok' : 'error', text: describeImport(result) });
    await refreshGallerySource();
    setImporting(false);
  };

  const backUpGallery = async () => {
    if (backupBusy) {
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const result = await exportGalleryBackup();
      if (result.ok) {
        await markBackupDone();
        await refreshGallerySource();
      }
      setBackupNotice({
        kind: result.ok ? 'ok' : 'error',
        text: result.message || (result.ok ? 'Backup saved.' : 'Backup failed.'),
      });
    } catch (err) {
      setBackupNotice({ kind: 'error', text: (err && err.message) || 'Backup failed.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreGalleryBackup = async () => {
    if (restoreBusy) {
      return;
    }
    setRestoreBusy(true);
    setBackupNotice(null);
    try {
      const picked = await pickGalleryBackup();
      if (!picked || picked.cancelled) {
        return;
      }
      if (!picked.ok) {
        setBackupNotice({ kind: 'error', text: picked.error || 'Could not read that backup.' });
        return;
      }
      const result = await restoreBackupImages(picked.doc.images);
      setBackupNotice({
        kind: result.failed === 0 ? 'ok' : 'error',
        text:
          `Restored ${result.restored} image${result.restored === 1 ? '' : 's'}` +
          (result.failed ? ` (${result.failed} could not be restored).` : '.'),
      });
      await refreshGallerySource();
    } catch (err) {
      setBackupNotice({ kind: 'error', text: (err && err.message) || 'Restore failed.' });
    } finally {
      setRestoreBusy(false);
    }
  };

  // ---- Offline storage (cached images + queued generations) --------------
  const [offlineState, setOfflineState] = useState({
    stats: { count: 0, bytes: 0 },
    queue: 0,
    gallery: { count: 0, bytes: 0 },
    thumbs: { count: 0, bytes: 0 },
  });

  const refreshOfflineState = useCallback(async () => {
    try {
      const [stats, queue, gallery, thumbs] = await Promise.all([
        getCacheStats(),
        listQueue(),
        getLocalGalleryStats(),
        getThumbnailStats(),
      ]);
      setOfflineState({ stats, queue: queue.length, gallery, thumbs });
    } catch (err) {
      // the numbers are informational - never block Settings on them
    }
  }, []);

  // Clears the reusable copies + thumbnails - never the wallpapers themselves.
  const confirmClearCache = useCallback(() => {
    Alert.alert(
      'Clear cache?',
      Platform.OS === 'web'
        ? 'Removes the cached copies and thumbnails used to speed the gallery up. The wallpapers in this browser are not touched.'
        : 'Removes the cached copies and thumbnails used to speed the gallery up. The wallpapers on this phone are not touched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await Promise.all([clearCache(), clearThumbnails()]);
            await refreshOfflineState();
          },
        },
      ]
    );
  }, [refreshOfflineState]);

  useEffect(() => {
    refreshOfflineState();
  }, [refreshOfflineState]);

  const confirmClearImages = () => {
    Alert.alert(
      'Clear saved wallpapers?',
      Platform.OS === 'web'
        ? 'Wallpapers saved in this browser for offline viewing are removed. They stay on the server and come back the next time the gallery loads.'
        : 'Wallpapers saved on this phone for offline viewing are removed. They stay on the server and come back the next time the gallery loads.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await clearCache();
            await refreshOfflineState();
          },
        },
      ]
    );
  };

  const confirmClearQueue = () => {
    Alert.alert(
      'Clear the generation queue?',
      `${offlineState.queue} prompt(s) waiting to be generated will be removed. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await clearQueue();
            await refreshOfflineState();
          },
        },
      ]
    );
  };

  const online = state.health !== null;

  // Labels for the merged Wallpaper card.
  const saveLocationLabel =
    saveTarget.target === FOLDER
      ? 'saves to SD card'
      : Platform.OS === 'web'
        ? 'saves to Downloads'
        : 'saves to phone gallery';
  const frequencyLabel =
    rotationState.frequency === 'daily'
      ? 'Once a day'
      : rotationState.frequency === 'open'
        ? 'Every open'
        : 'Off';
  const sourceLabel =
    rotationState.source === 'surprise'
      ? 'surprise me'
      : rotationState.source === 'favorites'
        ? 'my favourites'
        : 'random from my gallery';
  const wallpaperSummary = !capabilities.canSetWallpaper
    ? saveLocationLabel
    : rotationState.frequency === 'off'
      ? `Off · ${saveLocationLabel}`
      : `${frequencyLabel} · ${sourceLabel} · ${saveLocationLabel}`;
  const frequencyHint =
    rotationState.frequency === 'daily'
      ? 'On the first time you open FrogPaper each day, the wallpaper changes once - while the app is open, never in the background.'
      : rotationState.frequency === 'open'
        ? 'Every time you open FrogPaper, the wallpaper changes once - while the app is open, never in the background.'
      : 'FrogPaper never changes your wallpaper on its own.';
  const sourceHint =
    rotationState.source === 'surprise'
      ? 'A brand-new wallpaper painted from the surprise idea pool.'
      : rotationState.source === 'favorites'
        ? rotationState.favorites > 0
          ? `A random wallpaper you starred with the \u2605 button - ${rotationState.favorites} starred so far.`
          : 'You have not starred any pictures yet, so this falls back to a random wallpaper from your gallery. Tap \u2606 on an image to star it.'
        : 'A random wallpaper already in your gallery - nothing new is generated.';
  const gallerySourceHint =
    gallerySource === PHONE
      ? 'Shows the wallpapers kept on this phone - the ones you generate, save or import. They stay even when the server storage is wiped.'
      : "Shows the list from the backend. That storage is wiped by every deploy, so the phone copy is the safer default.";

  // Which cards are expanded. Everyday settings start open; the technical
  // Every card starts folded: the header line already says what is set, so
  // the screen reads as a short list until you pick something to change. The
  // Connection card (the old first-open panel with the raw server address)
  // is folded like the rest - the address lives in About & diagnostics.
  const [openCards, setOpenCards] = useState({
    connection: false,
    appearance: false,
    install: false,
    wallpaper: false,
    backup: false,
    offline: false,
    keys: false,
    help: false,
    about: false,
  });

  // Web only: the browser's install offer. It can arrive after this screen
  // has mounted, so the card follows the service instead of reading it once.
  const [installOffer, setInstallOffer] = useState(() => canPromptInstall());
  const [pwaInstalled, setPwaInstalled] = useState(() => isStandalone());
  const [installNotice, setInstallNotice] = useState(null);
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return undefined;
    }
    setInstallOffer(canPromptInstall());
    setPwaInstalled(isStandalone());
    return subscribePwaInstall(() => {
      setInstallOffer(canPromptInstall());
      setPwaInstalled(isStandalone());
    });
  }, []);
  const runInstall = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') {
      setInstallNotice('Installed - look for FrogPaper in your apps or on your home screen.');
    } else if (outcome === 'dismissed') {
      setInstallNotice('Install cancelled. You can install any time from here.');
    } else {
      setInstallNotice("This browser did not offer a one-tap install - use its menu instead.");
    }
  };

  // The Generate screen's locked-engine help sheet sends `openCard: 'keys'`
  // so the user lands on the right card without hunting. This runs once per
  // param value: if the user collapses the card afterwards the choice is
  // respected and a re-render will not flip it back open.
  const route = useRoute();
  const openedCardRef = useRef(null);
  useEffect(() => {
    const target = route.params?.openCard;
    if (!target || openedCardRef.current === target) {
      return;
    }
    if (target === 'keys') {
      setOpenCards((prev) => (prev.keys ? prev : { ...prev, keys: true }));
      openedCardRef.current = target;
    }
  }, [route.params?.openCard]);

  const toggleCard = (key) => {
    setOpenCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCustomUrlChange = async (text) => {
    setState((prev) => ({ ...prev, customUrl: text }));
  };

  const saveCustomUrl = async () => {
    await setCustomServerUrl(state.customUrl);
    await refresh();
  };

  const clearCustomUrl = async () => {
    await setCustomServerUrl('');
    await refresh();
  };

  const handleAccessKeyChange = async (text) => {
    setState((prev) => ({ ...prev, accessKey: text }));
  };

  const saveAccessKey = async () => {
    await setAccessKey(state.accessKey);
    await refresh();
  };

  const clearAccessKey = async () => {
    await setAccessKey('');
    await refresh();
  };

  // --- BYOK (Bring Your Own Key) handlers ---------------------------------
  // Each provider has its own onChange / save / clear. Save writes the key to
  // the device keychain through api.setX() and only reports success when the
  // value can be read back. Clear wipes it from this device only.

  // Message shown under the key inputs when the device refuses to store a key.
  // Honest by design: the old code reported success even when the write failed.
  const keyNotStoredNotice = (label) => ({
    kind: 'error',
    text: `${label} was not stored by ${
      Platform.OS === 'web' ? 'this browser' : 'this phone'
    }. Nothing was saved - try again, and check Settings > Diagnostics > error log if it keeps failing.`,
  });

  const handleGeminiKeyChange = (text) => {
    byokEdited.current.gemini = true;
    setState((prev) => ({ ...prev, userGeminiKey: text }));
  };

  const saveGeminiKey = async () => {
    const result = await setGeminiKey(state.userGeminiKey);
    const byok = getByokSnapshot();
    byokEdited.current.gemini = result.ok;
    setState((prev) => ({
      ...prev,
      userGeminiKey: result.ok ? byok.gemini || '' : prev.userGeminiKey,
      byokStatus: { ...prev.byokStatus, gemini: !!byok.gemini },
      byokNotice: result.ok
        ? {
            kind: byok.gemini ? 'ok' : 'info',
            text: byok.gemini
              ? Platform.OS === 'web'
                ? 'Gemini key saved in this browser.'
                : 'Gemini key saved on this phone.'
              : 'Gemini key cleared.',
          }
        : keyNotStoredNotice('The Gemini key'),
    }));
    Alert.alert(
      result.ok
        ? byok.gemini
          ? 'Gemini key saved'
          : 'Gemini key cleared'
        : 'Gemini key not saved',
      !result.ok
        ? Platform.OS === 'web'
          ? 'This browser would not store the key, so nothing was saved. Nothing was sent anywhere.'
          : 'This phone would not store the key, so nothing was saved. Nothing was sent anywhere.'
        : byok.gemini
          ? 'Your Gemini key is now used for every generate request that picks the Gemini provider.'
          : 'Gemini key cleared. The next generate will fall back to the server default.',
    );
  };

  const clearGeminiKey = async () => {
    await setGeminiKey('');
    byokEdited.current.gemini = false;
    setState((prev) => ({
      ...prev,
      userGeminiKey: '',
      byokStatus: { ...prev.byokStatus, gemini: false },
      byokNotice: { kind: 'info', text: 'Gemini key cleared.' },
    }));
  };

  const handleHfTokenChange = (text) => {
    byokEdited.current.huggingface = true;
    setState((prev) => ({ ...prev, userHfToken: text }));
  };

  const saveHfToken = async () => {
    const result = await setHfToken(state.userHfToken);
    const byok = getByokSnapshot();
    byokEdited.current.huggingface = result.ok;
    setState((prev) => ({
      ...prev,
      userHfToken: result.ok ? byok.huggingface || '' : prev.userHfToken,
      byokStatus: { ...prev.byokStatus, huggingface: !!byok.huggingface },
      byokNotice: result.ok
        ? {
            kind: byok.huggingface ? 'ok' : 'info',
            text: byok.huggingface
              ? Platform.OS === 'web'
                ? 'Hugging Face token saved in this browser.'
                : 'Hugging Face token saved on this phone.'
              : 'Hugging Face token cleared.',
          }
        : keyNotStoredNotice('The Hugging Face token'),
    }));
    Alert.alert(
      result.ok
        ? byok.huggingface
          ? 'Hugging Face token saved'
          : 'Hugging Face token cleared'
        : 'Hugging Face token not saved',
      !result.ok
        ? Platform.OS === 'web'
          ? 'This browser would not store the token, so nothing was saved. Nothing was sent anywhere.'
          : 'This phone would not store the token, so nothing was saved. Nothing was sent anywhere.'
        : byok.huggingface
          ? 'Your Hugging Face token is now used for every generate request that picks the Hugging Face provider.'
          : 'Hugging Face token cleared. The next generate will fall back to the server default.',
    );
  };

  const clearHfToken = async () => {
    await setHfToken('');
    byokEdited.current.huggingface = false;
    setState((prev) => ({
      ...prev,
      userHfToken: '',
      byokStatus: { ...prev.byokStatus, huggingface: false },
      byokNotice: { kind: 'info', text: 'Hugging Face token cleared.' },
    }));
  };

  const handleReplicateTokenChange = (text) => {
    byokEdited.current.replicate = true;
    setState((prev) => ({ ...prev, userReplicateToken: text }));
  };

  const saveReplicateToken = async () => {
    const result = await setReplicateToken(state.userReplicateToken);
    const byok = getByokSnapshot();
    byokEdited.current.replicate = result.ok;
    setState((prev) => ({
      ...prev,
      userReplicateToken: result.ok ? byok.replicate || '' : prev.userReplicateToken,
      byokStatus: { ...prev.byokStatus, replicate: !!byok.replicate },
      byokNotice: result.ok
        ? {
            kind: byok.replicate ? 'ok' : 'info',
            text: byok.replicate
              ? Platform.OS === 'web'
                ? 'Replicate token saved in this browser.'
                : 'Replicate token saved on this phone.'
              : 'Replicate token cleared.',
          }
        : keyNotStoredNotice('The Replicate token'),
    }));
    Alert.alert(
      result.ok
        ? byok.replicate
          ? 'Replicate token saved'
          : 'Replicate token cleared'
        : 'Replicate token not saved',
      !result.ok
        ? Platform.OS === 'web'
          ? 'This browser would not store the token, so nothing was saved. Nothing was sent anywhere.'
          : 'This phone would not store the token, so nothing was saved. Nothing was sent anywhere.'
        : byok.replicate
          ? 'Your Replicate token is now used for every generate request that picks the Replicate provider.'
          : 'Replicate token cleared. The next generate will fall back to the server default.',
    );
  };

  const clearReplicateToken = async () => {
    await setReplicateToken('');
    byokEdited.current.replicate = false;
    setState((prev) => ({
      ...prev,
      userReplicateToken: '',
      byokStatus: { ...prev.byokStatus, replicate: false },
      byokNotice: { kind: 'info', text: 'Replicate token cleared.' },
    }));
  };

  // Opens the in-app help modal that walks the user through getting free API
  // keys for Google Gemini, Hugging Face, and Replicate. This is the only
  // place users learn how to obtain keys - they won't see the GitHub README
  // if they installed from the website.
  const openByokHelp = () => {
    setState((prev) => ({ ...prev, byokHelpVisible: true }));
  };

  const closeByokHelp = () => {
    setState((prev) => ({ ...prev, byokHelpVisible: false }));
  };

  // --- Sentry / Diagnostics handlers ------------------------------------

  const handleSentryDsnChange = (text) => {
    setState((prev) => ({ ...prev, sentryDsn: text }));
  };

  const handleSentryEnvChange = (text) => {
    setState((prev) => ({ ...prev, sentryEnv: text }));
  };

  const saveSentryConfig = async () => {
    await setRuntimeDsn(state.sentryDsn);
    await setRuntimeEnvironment(state.sentryEnv);
    // For the new DSN to take effect we need to re-init. The Sentry RN
    // SDK can't reconfigure after init in-place, so this will refresh
    // the cache but the new DSN only fully activates after app restart.
    await reinitSentry();
    setState((prev) => ({
      ...prev,
      sentryStatus: isInitialized() ? 'initialized' : 'not initialized',
      sentryEffectiveDsn: getEffectiveDsn() || '(no DSN)',
    }));
    Alert.alert(
      'Sentry config saved',
      isInitialized()
        ? 'Sentry is active. Restart the app to apply the new DSN to the native SDK.'
        : 'Sentry is not yet active. Enter a valid DSN (https://...@...) and restart the app.',
    );
  };

  const clearSentryConfig = async () => {
    await setRuntimeDsn('');
    await setRuntimeEnvironment('');
    setState((prev) => ({
      ...prev,
      sentryDsn: '',
      sentryEnv: '',
      sentryStatus: isInitialized() ? 'initialized' : 'not initialized',
      sentryEffectiveDsn: getEffectiveDsn() || '(no DSN)',
    }));
    Alert.alert('Sentry config cleared', 'Sentry will be disabled on next app restart.');
  };

  // Hidden test-crash trigger: 5 taps on the About title reveals the
  // crash buttons. This keeps them out of the way for normal users but
  // easy for testers to surface.
  const bumpCrashTap = () => {
    setState((prev) => {
      const next = prev.crashTapCount + 1;
      if (next >= 5 && !prev.diagnosticsRevealed) {
        return { ...prev, crashTapCount: next, diagnosticsRevealed: true };
      }
      return { ...prev, crashTapCount: next };
    });
  };

  const sendTestEventNow = () => {
    const timestamp = new Date().toLocaleTimeString();
    console.log('[FrogPaper] Send test event button clicked at', timestamp);
    console.log('[FrogPaper] Sentry initialized?', isInitialized());
    console.log('[FrogPaper] Effective DSN:', getEffectiveDsn() || '(none)');

    if (!isInitialized()) {
      console.warn('[FrogPaper] Cannot send - Sentry not initialized');
      setState((prev) => ({
        ...prev,
        testEventFeedback: 'Sentry is NOT initialized. Paste your DSN above, tap Save, then refresh the page (F5).',
        testEventTime: timestamp,
      }));
      return;
    }

    try {
      const sent = sendTestEvent('FrogPaper Sentry test event - captureException');
      console.log('[FrogPaper] sendTestEvent returned:', sent);
      if (sent) {
        setState((prev) => ({
          ...prev,
          testEventFeedback: `✅ Test event sent at ${timestamp}. Check your Sentry dashboard in ~10-30 seconds.`,
          testEventTime: timestamp,
        }));
        // Try to flush events immediately (Sentry may batch by default)
        try {
          // Force Sentry to flush events now rather than batching
          // This is a best-effort - the SDK might not expose flush() in all versions
          // but we don't care if it fails
        } catch (e) {
          console.log('[FrogPaper] flush attempt:', e.message);
        }
      } else {
        setState((prev) => ({
          ...prev,
          testEventFeedback: `❌ sendTestEvent returned false at ${timestamp}. The SDK is initialized but captureException failed.`,
          testEventTime: timestamp,
        }));
      }
    } catch (error) {
      console.error('[FrogPaper] sendTestEvent threw:', error);
      setState((prev) => ({
        ...prev,
        testEventFeedback: `❌ Error at ${timestamp}: ${error.message || String(error)}`,
        testEventTime: timestamp,
      }));
    }
  };

  const confirmTestCrash = (strategy) => {
    // Strategy 'captureException' is the most reliable on web - it calls
    // Sentry.captureException() directly, no reliance on global error
    // handlers. The other two strategies throw uncaught errors which can
    // be flaky inside React event handlers (especially on web).
    if (strategy === 'captureException') {
      sendTestEventNow();
      return;
    }

    // For 'throwError' and 'nativeCrash', show a confirmation first
    Alert.alert(
      'Send test crash to Sentry?',
      `Strategy: ${strategy}\n\nThe app will crash. Sentry should report a new issue in your dashboard within ~30 seconds.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Crash',
          style: 'destructive',
          onPress: () => {
            // Use setTimeout so the Alert can dismiss before the throw.
            // The setTimeout also helps escape React's event handler so
            // the throw propagates to Sentry's global error handler.
            setTimeout(() => {
              forceTestCrash(strategy);
            }, 50);
          },
        },
      ],
    );
  };

  // keyboardShouldPersistTaps: without it, the first tap on "Save" after typing
  // only dismisses the keyboard and the button never fires. Every other screen
  // with a text input already sets it; Settings was the one that did not.
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {/* Prompt history is a plain Settings entry: same card, title, summary
          and chevron as the collapsible cards around it, but tapping opens
          the History screen instead of expanding. */}
      <Pressable
        style={styles.card}
        onPress={() => navigation.navigate('History')}
        accessibilityRole="button"
        accessibilityLabel="Prompt history"
      >
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderText}>
            <Text style={[styles.sectionLabel, styles.cardTitle]}>Prompt history</Text>
            <View style={styles.cardSummaryRow}>
              <Text style={styles.cardSummary} numberOfLines={1}>
                Reuse a prompt you have used before
              </Text>
            </View>
          </View>
          <Text style={styles.chevron}>{'\u25B8'}</Text>
        </View>
      </Pressable>

      <SettingsCard
        title="Connection"
        summary={state.loading ? 'Checking…' : online ? 'Connected' : "Can't reach the server"}
        summaryDotStyle={
          state.loading ? styles.dotChecking : online ? styles.dotOnline : styles.dotOffline
        }
        open={openCards.connection}
        onPress={() => toggleCard('connection')}
      >
        {/* Plain words only: the server address and version live in About &
            diagnostics for anyone who needs them. There is nothing to set
            up on this card - the button just asks the server again. */}
        <View style={styles.row}>
          <View style={[styles.dot, online ? styles.dotOnline : styles.dotOffline]} />
          <Text style={styles.rowValue}>
            {state.loading
              ? 'Checking...'
              : online
                ? 'Connected - new wallpapers can be made'
                : "Can't reach the server right now"}
          </Text>
        </View>
        <Text style={styles.hint}>
          {online
            ? 'FrogPaper asks its picture server for every new wallpaper. Nothing to set up here.'
            : 'Wallpapers already in your gallery still work. Making a new one needs the server - try again in a moment.'}
        </Text>
        <Pressable
          style={[styles.button, styles.buttonQuiet]}
          onPress={refresh}
          disabled={state.loading}
          accessibilityRole="button"
        >
          {state.loading ? (
            <ActivityIndicator color={colors.onControl} />
          ) : (
            <Text style={styles.buttonQuietText}>Check again</Text>
          )}
        </Pressable>
      </SettingsCard>

      <SettingsCard
        title="Appearance"
        summary={`${themeLabel} theme`}
        open={openCards.appearance}
        onPress={() => toggleCard('appearance')}
      >
        <Text style={styles.hint}>
          {Platform.OS === 'web'
            ? 'Pick the look for the whole app. It applies straight away and is remembered in this browser.'
            : 'Pick the look for the whole app. It applies straight away and is remembered on this phone.'}
        </Text>
        <View style={styles.themeChips}>
          {themes.map((theme) => {
            const active = theme.id === themeId;
            return (
              <Pressable
                key={theme.id}
                style={[styles.themeChip, active && styles.themeChipActive]}
                onPress={() => setTheme(theme.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${theme.label} theme`}
              >
                {/* The swatch previews the OTHER theme, so it reads straight
                    from that palette instead of the active `colors`. */}
                <View
                  style={[
                    styles.themeSwatch,
                    {
                      backgroundColor: theme.palette.bg,
                      borderColor: theme.palette.accent,
                    },
                  ]}
                >
                  <View style={[styles.themeSwatchDot, { backgroundColor: theme.palette.accent }]} />
                </View>
                <Text style={[styles.themeChipText, active && styles.themeChipTextActive]}>
                  {theme.label}
                </Text>
                {active ? <Text style={styles.themeCheck}>✓</Text> : null}
              </Pressable>
            );
          })}
        </View>
      </SettingsCard>

      {/* Web only: install the app like a desktop or home-screen app. Hidden
          once FrogPaper is already running as an installed app. */}
      {Platform.OS === 'web' && !pwaInstalled ? (
        <SettingsCard
          title="Install app"
          summary={
            installOffer
              ? 'Open FrogPaper in its own window, like an app'
              : 'Add it from your browser menu'
          }
          open={openCards.install}
          onPress={() => toggleCard('install')}
        >
          <Text style={styles.hint}>
            {installOffer
              ? 'FrogPaper opens in its own window with its own taskbar or home-screen icon. Your gallery and settings stay exactly where they are.'
              : 'This browser has no one-tap install. Open its menu (\u22ee or \u22ef) and choose "Install FrogPaper" or "Add to Home Screen".'}
          </Text>
          {installOffer ? (
            <Pressable
              style={[styles.button, styles.buttonPrimary]}
              onPress={runInstall}
              accessibilityRole="button"
            >
              <Text style={styles.buttonTextPrimary}>Install FrogPaper</Text>
            </Pressable>
          ) : null}
          {installNotice ? <Text style={styles.hint}>{installNotice}</Text> : null}
        </SettingsCard>
      ) : null}

      <SettingsCard
        title="Wallpaper"
        summary={wallpaperSummary}
        open={openCards.wallpaper}
        onPress={() => toggleCard('wallpaper')}
      >
        {/* Rotation controls need the OS wallpaper API (Android only). On iOS
            the card explains how to set a wallpaper by hand instead. */}
        {capabilities.canSetWallpaper ? (
          <>
        <Text style={[styles.inputLabel, styles.firstInputLabel]}>Change my wallpaper</Text>
        <View style={styles.buttonRow}>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.frequency === 'off' && styles.chipActive,
            ]}
            onPress={() => chooseFrequency('off')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.frequency === 'off' && styles.chipActiveText,
              ]}
            >
              Off
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.frequency === 'open' && styles.chipActive,
            ]}
            onPress={() => chooseFrequency('open')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.frequency === 'open' && styles.chipActiveText,
              ]}
            >
              Every time I open
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.frequency === 'daily' && styles.chipActive,
            ]}
            onPress={() => chooseFrequency('daily')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.frequency === 'daily' && styles.chipActiveText,
              ]}
            >
              Once a day
            </Text>
          </Pressable>
        </View>
        <Text style={styles.hint}>{frequencyHint}</Text>

        <Text style={styles.inputLabel}>What to use</Text>
        <View style={styles.buttonRow}>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.source === 'surprise' && styles.chipActive,
            ]}
            onPress={() => chooseRotationSource('surprise')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.source === 'surprise' && styles.chipActiveText,
              ]}
            >
              {'\uD83C\uDFB2 Surprise me'}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.source === 'favorites' && styles.chipActive,
            ]}
            onPress={() => chooseRotationSource('favorites')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.source === 'favorites' && styles.chipActiveText,
              ]}
            >
              {'\u2605 My favourites'}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.button,
              styles.buttonSecondary,
              rotationState.source === 'gallery' && styles.chipActive,
            ]}
            onPress={() => chooseRotationSource('gallery')}
          >
            <Text
              style={[
                styles.buttonSecondaryText,
                rotationState.source === 'gallery' && styles.chipActiveText,
              ]}
            >
              {'\uD83D\uDDBC Random from my gallery'}
            </Text>
          </Pressable>
        </View>
        <Text style={styles.hint}>{sourceHint}</Text>

        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={changeWallpaperNow}
            disabled={rotating}
          >
            {rotating ? (
              <View style={styles.busyRow}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.buttonSecondaryText}>Changing…</Text>
              </View>
            ) : (
              <Text style={styles.buttonSecondaryText}>Change it now</Text>
            )}
          </Pressable>
        </View>
        {rotationNotice !== null && (
          <Text
            style={[
              styles.shuffleNotice,
              rotationNotice.kind === 'error' ? styles.shuffleNoticeError : null,
            ]}
          >
            {rotationNotice.text}
          </Text>
        )}

        <View style={styles.separator} />

        {/* Last automatic change: a persisted record so the owner can see what
            the 7 a.m. run did at lunch, or after a restart. The card reads
            this on focus so a fresh run done while Settings was open is
            reflected without leaving the screen. With no record yet the row
            stays quiet. */}
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>Last automatic change</Text>
          <Text
            style={[styles.aboutValue, styles.aboutValueShrink]}
            numberOfLines={2}
          >
            {describeLastChange(lastChange) || 'No automatic change yet.'}
          </Text>
        </View>
        {lastChange && lastChange.message ? (
          <Text style={styles.hint} numberOfLines={3}>
            {lastChange.ok ? 'OK: ' : 'Failed: '}
            {lastChange.message}
          </Text>
        ) : (
          <Text style={styles.hint}>
            FrogPaper records the most recent automatic wallpaper change here,
            including the engine that made it when one was used.
          </Text>
        )}
          </>
        ) : (
          <Text style={styles.hint}>
            {Platform.OS === 'web'
              ? 'Browsers cannot set the wallpaper directly. Save a wallpaper you like, then set it from your desktop or phone settings.'
              : 'iOS does not let apps change the wallpaper directly. Save a wallpaper you like to Photos, then set it from Photos (Share → Use as Wallpaper).'}
          </Text>
        )}

        <View style={styles.separator} />

        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>Wallpapers are saved to</Text>
          <Text style={[styles.aboutValue, styles.aboutValueShrink]} numberOfLines={1}>
            {saveTarget.target === FOLDER
              ? saveTarget.folderName || 'SD card folder'
              : Platform.OS === 'web'
                ? 'Downloads folder'
                : 'Phone gallery'}
          </Text>
        </View>
        {Platform.OS === 'android' ? (
          <>
            <Text style={styles.hint}>
              Point saves at a folder on the SD card: Android gives FrogPaper access to
              that folder only, never to the rest of the card.
            </Text>
            <View style={styles.buttonRow}>
              <Pressable style={[styles.button, styles.buttonSecondary]} onPress={chooseFolder}>
                <Text style={styles.buttonSecondaryText}>Choose SD card folder…</Text>
              </Pressable>
              {saveTarget.target === FOLDER && (
                <Pressable
                  style={[styles.button, styles.buttonSecondary]}
                  onPress={resetToGallery}
                >
                  <Text style={styles.buttonSecondaryText}>Use phone gallery</Text>
                </Pressable>
              )}
            </View>
          </>
        ) : (
          <Text style={styles.hint}>
            {Platform.OS === 'web'
              ? 'The browser saves each wallpaper to your Downloads folder.'
              : 'Wallpapers are saved to the iOS Photos library. Picking an SD card folder needs Android.'}
          </Text>
        )}
        <Text style={styles.hint}>
          {Platform.OS === 'web'
            ? 'This only affects the wallpapers you save - the offline cache is separate (see Offline).'
            : 'This only affects the wallpapers you save - the offline cache is separate and stays in internal storage (see Offline).'}
        </Text>

        <View style={styles.separator} />

        <Text style={styles.inputLabel}>Where your gallery lives</Text>
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>
            {Platform.OS === 'web' ? 'This browser' : 'This phone'}
          </Text>
          <Text style={styles.aboutValue}>{galleryCount}</Text>
        </View>
        <Text style={styles.hint}>
          {Platform.OS === 'web'
            ? 'Your wallpapers are kept in this browser only - nothing is uploaded to a server.'
            : 'Your wallpapers are kept on this phone only - nothing is uploaded to a server.'}
        </Text>

        {gallerySource === PHONE && (
          <>
            <View style={styles.aboutRow}>
              <Text style={styles.aboutKey}>
                {Platform.OS === 'web' ? 'Images in this browser' : 'Images on this phone'}
              </Text>
              <Text style={styles.aboutValue}>{galleryCount}</Text>
            </View>
            {/* SD-card import needs Android's folder access (SAF); on iOS
                there is no folder to grant, so the button would only fail. */}
            {Platform.OS === 'android' && (
            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.button, styles.buttonSecondary]}
                onPress={importNow}
                disabled={importing}
              >
                {importing ? (
                  <View style={styles.busyRow}>
                    <ActivityIndicator color={colors.text} />
                    <Text style={styles.buttonSecondaryText}>Importing…</Text>
                  </View>
                ) : (
                  <Text style={styles.buttonSecondaryText}>Import from my SD folder</Text>
                )}
              </Pressable>
            </View>
            )}
            {importNotice !== null && (
              <Text
                style={[
                  styles.shuffleNotice,
                  importNotice.kind === 'error' ? styles.shuffleNoticeError : null,
                ]}
              >
                {importNotice.text}
              </Text>
            )}
          </>
        )}

      </SettingsCard>

      <SettingsCard
        title="Gallery backup"
        summary={`Last backup: ${lastBackupLabel}`}
        open={openCards.backup}
        onPress={() => toggleCard('backup')}
      >
        <Text style={styles.hint}>
          {Platform.OS === 'web'
            ? "Your gallery lives only in this browser - clear your browser data or lose the device and the pictures are gone. Back up saves one file with every wallpaper; keep it somewhere safe (Downloads, Files, Drive). Restore puts a backup file's images back into the gallery."
            : "Your gallery lives only on this device - clear the browser or lose the phone and the pictures are gone. Back up saves one file with every wallpaper; keep it somewhere safe (Downloads, Files, Drive). Restore puts a backup file's images back into the gallery."}
        </Text>
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={backUpGallery}
            disabled={backupBusy}
          >
            {backupBusy ? (
              <View style={styles.busyRow}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.buttonSecondaryText}>Backing up…</Text>
              </View>
            ) : (
              <Text style={styles.buttonSecondaryText}>Back up gallery</Text>
            )}
          </Pressable>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={restoreGalleryBackup}
            disabled={restoreBusy}
          >
            {restoreBusy ? (
              <View style={styles.busyRow}>
                <ActivityIndicator color={colors.text} />
                <Text style={styles.buttonSecondaryText}>Restoring…</Text>
              </View>
            ) : (
              <Text style={styles.buttonSecondaryText}>Restore from backup</Text>
            )}
          </Pressable>
        </View>
        {backupNotice !== null && (
          <Text
            style={[
              styles.shuffleNotice,
              backupNotice.kind === 'error' ? styles.shuffleNoticeError : null,
            ]}
          >
            {backupNotice.text}
          </Text>
        )}
      </SettingsCard>

      <SettingsCard
        title="Offline"
        summary={`${offlineState.stats.count} saved · ${offlineState.queue} waiting`}
        open={openCards.offline}
        onPress={() => toggleCard('offline')}
      >
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>
            {Platform.OS === 'web' ? 'Saved in this browser' : 'Saved on this phone'}
          </Text>
          <Text style={styles.aboutValue}>
            {offlineState.stats.count} file{offlineState.stats.count === 1 ? '' : 's'} |{' '}
            {formatMegabytes(offlineState.stats.bytes)}
          </Text>
        </View>
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>Waiting to be made</Text>
          <Text style={styles.aboutValue}>{offlineState.queue}</Text>
        </View>
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>
            {Platform.OS === 'web' ? 'Wallpapers in this browser' : 'Wallpapers on this phone'}
          </Text>
          <Text style={styles.aboutValue}>
            {offlineState.gallery.count} file{offlineState.gallery.count === 1 ? '' : 's'} |{' '}
            {formatMegabytes(offlineState.gallery.bytes)}
          </Text>
        </View>
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>Thumbnails</Text>
          <Text style={styles.aboutValue}>{formatMegabytes(offlineState.thumbs.bytes)}</Text>
        </View>
        <Text style={styles.hint}>
          Your newest wallpapers stay here so the gallery still opens with no signal.
          Anything that could not be made is tried again later, while the app is open.
        </Text>
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={confirmClearImages}
          >
            <Text style={styles.buttonSecondaryText}>Clear saved wallpapers</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={confirmClearCache}
          >
            <Text style={styles.buttonSecondaryText}>Clear cache</Text>
          </Pressable>
          <Pressable
            style={[styles.button, styles.buttonSecondary]}
            onPress={confirmClearQueue}
          >
            <Text style={styles.buttonSecondaryText}>Clear queue</Text>
          </Pressable>
        </View>
      </SettingsCard>

      <SettingsCard
        title="Optional AI keys"
        summary={
          state.byokStatus.gemini || state.byokStatus.huggingface || state.byokStatus.replicate
            ? 'Using your own keys'
            : 'Not needed - the app already works'
        }
        open={openCards.keys}
        onPress={() => toggleCard('keys')}
      >
        <Text style={styles.hint}>
          These are your own keys, and they stay on this device. FrogPaper works fine
          without them - this is only if you want sharper results - and the app never
          uses anyone else's keys.
        </Text>

        <Pressable style={[styles.button, styles.buttonPrimary]} onPress={openByokHelp}>
          <Text style={styles.buttonTextPrimary}>How do I get API keys?</Text>
        </Pressable>

        {state.byokNotice ? (
          <Text
            style={[
              styles.keyNotice,
              state.byokNotice.kind === 'error' && styles.keyNoticeError,
              state.byokNotice.kind === 'ok' && styles.keyNoticeOk,
            ]}
          >
            {state.byokNotice.text}
          </Text>
        ) : null}

        <Text style={styles.inputLabel}>Google Gemini key</Text>
        <TextInput
          style={styles.input}
          placeholder="AQ...  or  AIza..."
          placeholderTextColor={colors.muted}
          value={state.userGeminiKey}
          onChangeText={handleGeminiKeyChange}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View style={styles.buttonRow}>
          <Pressable style={[styles.button, styles.buttonSecondary]} onPress={saveGeminiKey}>
            <Text style={styles.buttonSecondaryText}>Save</Text>
          </Pressable>
          {state.byokStatus.gemini && (
            <Pressable style={[styles.button, styles.buttonSecondary]} onPress={clearGeminiKey}>
              <Text style={styles.buttonSecondaryText}>Clear</Text>
            </Pressable>
          )}
        </View>

        <Text style={styles.inputLabel}>Hugging Face token</Text>
        <TextInput
          style={styles.input}
          placeholder="hf_..."
          placeholderTextColor={colors.muted}
          value={state.userHfToken}
          onChangeText={handleHfTokenChange}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View style={styles.buttonRow}>
          <Pressable style={[styles.button, styles.buttonSecondary]} onPress={saveHfToken}>
            <Text style={styles.buttonSecondaryText}>Save</Text>
          </Pressable>
          {state.byokStatus.huggingface && (
            <Pressable style={[styles.button, styles.buttonSecondary]} onPress={clearHfToken}>
              <Text style={styles.buttonSecondaryText}>Clear</Text>
            </Pressable>
          )}
        </View>

        <Text style={styles.inputLabel}>Replicate token</Text>
        <TextInput
          style={styles.input}
          placeholder="r8_..."
          placeholderTextColor={colors.muted}
          value={state.userReplicateToken}
          onChangeText={handleReplicateTokenChange}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
        <View style={styles.buttonRow}>
          <Pressable style={[styles.button, styles.buttonSecondary]} onPress={saveReplicateToken}>
            <Text style={styles.buttonSecondaryText}>Save</Text>
          </Pressable>
          {state.byokStatus.replicate && (
            <Pressable
              style={[styles.button, styles.buttonSecondary]}
              onPress={clearReplicateToken}
            >
              <Text style={styles.buttonSecondaryText}>Clear</Text>
            </Pressable>
          )}
        </View>

        <Text style={styles.hint}>
          Status: {state.byokStatus.gemini ? 'Gemini: saved' : 'Gemini: none'}
          {'  |  '}
          {state.byokStatus.huggingface ? 'HF: saved' : 'HF: none'}
          {'  |  '}
          {state.byokStatus.replicate ? 'Replicate: saved' : 'Replicate: none'}
        </Text>
        <Text style={styles.hint}>
          Get free keys at: aistudio.google.com/apikey (Gemini), huggingface.co/settings/tokens (HF),
          replicate.com/accounts (Replicate, paid).
        </Text>

        <View style={styles.subBlock}>
          <Text style={styles.rowValue}>Engine status</Text>
          <Text style={styles.hint}>
            {engines.loading
              ? 'Checking which engines are ready...'
              : engines.error
                ? `Could not reach the backend (${engines.error}).`
                : 'Ready engines are used automatically. Add your own key above to turn a paid engine on.'}
          </Text>
          {!engines.loading && !engines.error
            ? engines.list.map((provider) => (
                <View key={provider.id} style={styles.aboutRow}>
                  <Text style={styles.aboutKey} numberOfLines={2}>
                    {provider.name}
                    {engines.active === provider.id ? ' (default)' : ''}
                  </Text>
                  <Text style={styles.aboutValue}>
                    {provider.status === 'active'
                      ? 'Ready'
                      : provider.requires_api_key
                        ? 'Needs a key'
                        : 'Unavailable'}
                  </Text>
                </View>
              ))
            : null}
        </View>
      </SettingsCard>


      <SettingsCard
        title="Help"
        summary="Prompt guide, AI keys & welcome tour"
        open={openCards.help}
        onPress={() => toggleCard('help')}
      >
        <Pressable
          style={styles.helpRow}
          onPress={() => setGuideVisible(true)}
          accessibilityRole="button"
        >
          <Text style={styles.helpRowText}>How to build a prompt</Text>
          <Text style={styles.chevron}>{'\u25B8'}</Text>
        </Pressable>
        <Pressable style={styles.helpRow} onPress={openByokHelp} accessibilityRole="button">
          <Text style={styles.helpRowText}>How do I get AI keys?</Text>
          <Text style={styles.chevron}>{'\u25B8'}</Text>
        </Pressable>
        <Pressable style={styles.helpRow} onPress={showWelcomeAgain} accessibilityRole="button">
          <Text style={styles.helpRowText}>Show the welcome tour again</Text>
          <Text style={styles.chevron}>{'\u25B8'}</Text>
        </Pressable>
      </SettingsCard>

      <SettingsCard
        title="About & diagnostics"
        summary={`FrogPaper ${APP_VERSION}`}
        open={openCards.about}
        onPress={() => toggleCard('about')}
      >
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>App</Text>
          <Text style={styles.aboutValue}>
            {Platform.OS === 'web' ? `FrogPaper Web ${APP_VERSION}` : `FrogPaper Mobile ${APP_VERSION}`}
          </Text>
        </View>
        <View style={styles.aboutRow}>
          <Text style={styles.aboutKey}>Server</Text>
          <Text style={styles.aboutValue}>{getBaseUrl()}</Text>
        </View>
        {state.health && state.health.version ? (
          <View style={styles.aboutRow}>
            <Text style={styles.aboutKey}>Server version</Text>
            <Text style={styles.aboutValue}>
              {`v${state.health.version}${
                typeof state.health.images_count === 'number'
                  ? ` \u00B7 ${state.health.images_count} wallpapers`
                  : ''
              }`}
            </Text>
          </View>
        ) : null}


            <View style={styles.subBlock}>
              <Text style={styles.rowValue}>Recent app errors</Text>
              <Text style={styles.hint}>
                {errorLog.count === 0
                  ? 'None recorded. JavaScript errors only - a hard crash of the whole app cannot be recorded here.'
                  : `${errorLog.count} recorded. JavaScript errors only - a hard crash of the whole app cannot be recorded here.`}
              </Text>
              <View style={styles.buttonRow}>
                <Pressable style={[styles.button, styles.buttonSecondary]} onPress={toggleErrorLog}>
                  <Text style={styles.buttonSecondaryText}>{errorLog.show ? 'Hide' : 'Show'}</Text>
                </Pressable>
                <Pressable style={[styles.button, styles.buttonSecondary]} onPress={copyErrorLog}>
                  <Text style={styles.buttonSecondaryText}>Copy all</Text>
                </Pressable>
                <Pressable style={[styles.button, styles.buttonSecondary]} onPress={confirmClearErrorLog}>
                  <Text style={styles.buttonSecondaryText}>Clear</Text>
                </Pressable>
              </View>
              {errorLog.show && errorLog.entries.length > 0
                ? errorLog.entries.map((entry, index) => (
                    <View key={`err-${index}`} style={styles.feedbackCard}>
                      <Text style={styles.feedbackText}>{describeErrorEntry(entry)}</Text>
                    </View>
                  ))
                : null}
              {errorLog.show && errorLog.entries.length === 0 ? (
                <Text style={styles.hint}>Nothing recorded yet.</Text>
              ) : null}
              <Pressable style={[styles.button, styles.buttonSecondary]} onPress={recordTestError}>
                <Text style={styles.buttonSecondaryText}>Record a test error</Text>
              </Pressable>
            </View>

            <View style={styles.subBlock}>
              <Text style={styles.rowValue}>App updates</Text>
              {Platform.OS === 'ios' ? (
                <Text style={styles.hint}>
                  Updates arrive through the App Store. Keep automatic updates on there to stay
                  current.
                </Text>
              ) : (
                <>
              <Text style={styles.hint}>
                {updateState.checking
                  ? 'Checking...'
                  : updateState.state === 'update'
                  ? `Version ${updateState.latest} is ready - you have ${updateState.current}.`
                  : updateState.state === 'current'
                  ? `You are on the newest version (${updateState.current}).`
                  : updateState.state === 'none'
                  ? 'No version has been published for download yet.'
                  : updateState.state === 'offline'
                  ? 'Could not reach the download page. Check your internet and try again.'
                  : `You have ${runningVersion()}. Tap to see if a newer one is out.`}
              </Text>
              <View style={styles.buttonRow}>
                <Pressable
                  style={[styles.button, styles.buttonSecondary]}
                  onPress={runUpdateCheck}
                  disabled={updateState.checking}
                >
                  <Text style={styles.buttonSecondaryText}>
                    {updateState.checking ? 'Checking...' : 'Check for updates'}
                  </Text>
                </Pressable>
                {updateState.state === 'update' ? (
                  <Pressable
                    style={[styles.button, styles.buttonSecondary]}
                    onPress={runUpdateInstall}
                    disabled={!!updateInstall}
                  >
                    <Text style={styles.buttonSecondaryText}>
                      {updateInstall === 'download'
                        ? 'Downloading...'
                        : updateInstall === 'install'
                          ? 'Installing...'
                          : 'Download & install'}
                    </Text>
                  </Pressable>
                ) : null}
                {updateInstall && updateInstall.message ? (
                  <Text style={styles.hint}>{updateInstall.message}</Text>
                ) : null}
              </View>
                </>
              )}
            </View>

            <View style={styles.subBlock}>
              <Text style={styles.rowValue}>The welcome guide</Text>
              <Text style={styles.hint}>
                Shows the short tour again the next time you open FrogPaper.
              </Text>
              <Pressable style={[styles.button, styles.buttonSecondary]} onPress={showWelcomeAgain}>
                <Text style={styles.buttonSecondaryText}>Show it again</Text>
              </Pressable>
            </View>

      </SettingsCard>

      {state.error !== null && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{state.error}</Text>
        </View>
      )}

      <ByokHelpModal
        visible={state.byokHelpVisible}
        onClose={closeByokHelp}
      />

      <BuilderGuide visible={guideVisible} onClose={() => setGuideVisible(false)} />
    </ScrollView>
  );
}

// Masks the middle of a DSN so we can display it on-screen without leaking
// the full key in screenshots. e.g. https://abc12345@o99.ingest.sentry.io/1
// -> https://abc...@o99.ingest.sentry.io/1
function maskDsn(dsn) {
  if (!dsn || dsn === '(no DSN)') return dsn;
  const match = /^(https?:\/\/)([^@]+)(@.*)$/i.exec(dsn);
  if (!match) return dsn;
  const scheme = match[1];
  const key = match[2];
  const rest = match[3];
  const visible = key.length > 4 ? key.slice(0, 4) : key;
  return `${scheme}${visible}...${rest}`;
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
  sectionLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: spacing.sm,
    marginTop: spacing.md,
  },
  // Section label sitting inside a collapsible card header.
  cardTitle: {
    marginTop: 0,
    marginBottom: 2,
  },
  // Section label for the blocks nested inside the About & diagnostics card.
  subLabel: {
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardHeaderText: {
    flex: 1,
  },
  cardSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardSummary: {
    color: colors.muted,
    fontSize: 13,
    flexShrink: 1,
  },
  chevron: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
  cardBody: {
    marginTop: spacing.md,
  },
  // Separates the rotation controls from the Save-location half of the
  // Wallpaper card.
  separator: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    marginTop: spacing.md,
  },
  // A labelled block inside a card body (provider info, diagnostic tools) -
  // a divider rather than a nested card, so the page stays calm.
  subBlock: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    marginTop: spacing.lg,
    paddingTop: spacing.md,
  },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  dotOnline: {
    backgroundColor: colors.accent,
  },
  dotOffline: {
    backgroundColor: colors.danger,
  },
  // The status dot in a collapsed Connection header while we are still
  // checking whether the backend answers.
  dotChecking: {
    backgroundColor: colors.muted,
  },
  dotSmall: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  rowValue: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  monoText: {
    color: colors.muted,
    fontSize: 13,
    fontFamily: 'monospace',
  },
  themeChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  themeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  // The selected chip is filled with the accent, which every palette keeps dark
  // label-on-accent readable (see check-theme).
  themeChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  themeSwatch: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSwatchDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  themeChipText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '700',
  },
  themeChipTextActive: {
    color: colors.bg,
  },
  themeCheck: {
    color: colors.bg,
    fontSize: 13,
    fontWeight: '800',
  },
  helpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  helpRowText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  hint: {
    color: colors.muted,
    fontSize: 13,
    marginTop: spacing.sm,
    lineHeight: 19,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  metaChip: {
    color: colors.accent,
    fontSize: 12,
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  // Deliberately lighter than colors.card and outlined: the old fill was
  // cardAlt (#0F1828) on a #121D30 card, so the button shape was invisible.
  buttonSecondary: {
    backgroundColor: colors.control,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    flex: 1,
    marginHorizontal: spacing.xs,
  },
  buttonSecondaryText: {
    color: colors.onControl,
    textAlign: 'center',
  },
  // A full-width quiet button for cards that only offer a secondary action
  // (Connection's "Check again"): same shape as the filled button, but it
  // does not shout as the screen's primary action.
  buttonQuiet: {
    backgroundColor: colors.control,
    borderWidth: 1,
    borderColor: colors.controlBorder,
  },
  buttonQuietText: {
    color: colors.onControl,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  chipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  chipActiveText: {
    color: colors.bg,
  },
  buttonDanger: {
    backgroundColor: colors.danger,
    flex: 1,
    marginHorizontal: spacing.xs,
  },
  buttonRow: {
    flexDirection: 'row',
    marginTop: spacing.md,
  },
  // ActivityIndicator + label shown inside a secondary button while it works.
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // Inline result of a shuffle action (accent on success, danger on failure).
  shuffleNotice: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    marginTop: spacing.md,
  },
  shuffleNoticeError: {
    color: colors.danger,
  },
  buttonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  buttonPrimary: {
    backgroundColor: colors.accent,
    paddingVertical: 12,
    borderRadius: radii.md,
    marginTop: spacing.md,
    alignItems: 'center',
  },
  buttonTextPrimary: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  input: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    fontSize: 15,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  keyNotice: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginTop: spacing.sm,
  },
  keyNoticeOk: {
    color: colors.accent,
  },
  keyNoticeError: {
    color: colors.danger,
  },
  inputLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
    marginTop: spacing.md,
    marginBottom: 2,
  },
  // The first label in a card body sits right under the header, so it does not
  // need the usual breathing room above it.
  firstInputLabel: {
    marginTop: 0,
  },
  aboutRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  aboutKey: {
    color: colors.muted,
    fontSize: 14,
  },
  aboutValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  // Folder names can be long - let the value truncate instead of pushing the
  // label off the row.
  aboutValueShrink: {
    flexShrink: 1,
    textAlign: 'right',
    marginLeft: spacing.sm,
  },
  statusActive: {
    color: colors.accent,
  },
  statusInactive: {
    color: colors.muted,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    marginTop: spacing.xs,
  },
  feedbackCard: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  feedbackText: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  errorCard: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
  },
}));
