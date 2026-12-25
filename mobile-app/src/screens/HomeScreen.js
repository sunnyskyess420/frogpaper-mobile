// Home - landing screen with live backend status and the main actions.
// Generate a wallpaper, Browse gallery and New wallpaper now (one-tap random
// shuffle) sit as action cards here; prompt history lives as a regular entry
// in Settings, and community chat is a bottom tab of its own. On iOS (where
// apps cannot set the wallpaper) the New wallpaper now card is hidden.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import api from '../services/api';
import {
  loadRotation,
  runOnLaunch,
} from '../services/wallpaperRotation';
import { describeQueueRun, listQueue, processQueue } from '../services/generationQueue';
import { getGallerySource, PHONE as PHONE_SOURCE } from '../services/gallerySource';
import { listLocalImages, localImageCount, saveLocalImage } from '../services/localGallery';
import { EXAMPLES, exampleUri, seedExamples } from '../services/examples';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';
import { refreshUpdateIfStale } from '../services/updateState';
import { RELEASES_URL, shouldPromptUpdate } from '../services/updateCheck';
import { apkInstallSupported, installUpdate } from '../services/apkUpdate';
import { hasSeenWelcome } from '../services/firstRun';
import { shuffleWallpaperOnce } from '../services/shuffle';
import { capabilities, saveToDevice, setAsWallpaper } from '../services/deviceMedia';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Storage key for the version string the user dismissed with "Later" or
// "Get update". A newer version later must re-prompt, so we store the
// version (not a boolean) - the decision helper compares it to record.latest.
const UPDATE_DISMISSED_KEY = '@frogpaper/update_prompt_dismissed';

// Formats retryAt as a local-time "Retrying after 3:40 PM" sentence, or
// returns an empty string when there is no concrete time to show. The
// device's own locale and timezone drive the format so the user reads a
// time that matches their clock, not a UTC value.

function retryAfterText(retryAt, prefix = 'Retrying after ') {
  if (typeof retryAt !== 'number' || !Number.isFinite(retryAt)) {
    return '';
  }
  try {
    const formatted = new Date(retryAt).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    return `${prefix}${formatted}.`;
  } catch (err) {
    return '';
  }
}

// One Home action card. Keeps TouchableOpacity (not Pressable) because the
// home checks drive these cards by type. On web it adds a slight border
// shift under the mouse pointer.
function ActionCard({ action, style }) {
  const [hovered, setHovered] = useState(false);
  const webHover =
    Platform.OS === 'web'
      ? {
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
        }
      : {};
  return (
    <TouchableOpacity
      style={[style, hovered && styles.actionCardHover]}
      onPress={action.onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      {...webHover}
    >
      <View style={styles.actionLabelRow}>
        <Text style={styles.actionLabel}>{action.label}</Text>
      </View>
      <Text style={styles.actionSub}>{action.sub}</Text>
    </TouchableOpacity>
  );
}

export default function HomeScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Wide browser windows get a desktop layout: a compact status bar, a
  // two-column action grid and a tighter header. Phones are unchanged.
  const isDesktop = Platform.OS === 'web' && width >= 768;
  const [status, setStatus] = useState({ state: 'checking', info: null });
  // Subtitle for the gallery card. Null means the server wording, which is
  // derived from the health check below.
  const [phoneGallerySub, setPhoneGallerySub] = useState(null);
  // Local gallery count, used to show the bundled "try an example" row only
  // while the gallery is empty. Null means unknown (server gallery or error).
  const [galleryCount, setGalleryCount] = useState(null);
  const [exampleUrls, setExampleUrls] = useState({});
  // Which bundled examples already live in the gallery (id -> true). The card
  // stays up until all four are collected or real wallpapers arrive.
  const [exampleSaved, setExampleSaved] = useState({});
  const [savingAll, setSavingAll] = useState(false);
  const [exampleNotice, setExampleNotice] = useState(null);
  // Full-screen preview of a bundled example (index into EXAMPLES, null =
  // closed). Examples are usable without saving - the modal offers download,
  // set-as-wallpaper (Android) and an optional save-to-gallery.
  const [exampleView, setExampleView] = useState(null);
  const [exampleBusy, setExampleBusy] = useState(false);
  const [exampleActionMsg, setExampleActionMsg] = useState(null);
  // Guards the merged wallpaper rotation so it can only fire once per app
  // launch, no matter how often the backend check re-runs (pull-to-refresh).
  const rotationRanRef = useRef(false);

  // ---- One-time update prompt (per release version) ----------------------
  // The first launch after a newer release shows a modal. "Later" or
  // "Get update" persists the dismissed version, so the modal stays quiet
  // for that release - but a still newer release later must prompt again,
  // so we store the version string (not a boolean) and compare it to the
  // record's `latest`. Never shows during the welcome walkthrough or for
  // current / offline / no-releases states.
  const [updateModal, setUpdateModal] = useState(null); // { latest, url } | null

  // ---- Queued generations (saved while the backend was unreachable) -------
  const [queueCount, setQueueCount] = useState(0);
  const [queueNotice, setQueueNotice] = useState(null);
  const queueRunRef = useRef(false);
  const queueRunningRef = useRef(false);

  // ---- Wallpaper rotation (off / every open / once a day) ----------------
  // Phases: 'hidden' (nothing happened) | 'running' | 'done' | 'already-run' |
  //         'cooldown' | 'failed'
  const [rotation, setRotation] = useState({ phase: 'hidden' });
  // Result text for the "New wallpaper now" copy on the button card.
  const [shuffleNotice, setShuffleNotice] = useState(null);

  // One-tap "set a random wallpaper now".
  const shuffleNow = useCallback(async () => {
    setShuffleNotice('Setting a random wallpaper...');
    const result = await shuffleWallpaperOnce().catch((err) => ({
      ok: false,
      message: (err && err.message) || 'Could not change the wallpaper.',
    }));
    setShuffleNotice(result.message);
  }, []);

  const refreshQueueCount = useCallback(async () => {
    try {
      setQueueCount((await listQueue()).length);
    } catch (err) {
      // the count is informational - never break Home over it
    }
  }, []);

  // The gallery source decides what this card advertises: the phone's own store,
  // or the server's count from the health check.
  const refreshGallerySub = useCallback(async () => {
    try {
      const source = await getGallerySource();
      if (source !== PHONE_SOURCE) {
        setPhoneGallerySub(null);
        setGalleryCount(null);
        setExampleSaved({});
        return;
      }
      const count = await localImageCount();
      const where = Platform.OS === 'web' ? 'in this browser' : 'on this phone';
      setPhoneGallerySub(count === 1 ? `1 wallpaper ${where}` : `${count} wallpapers ${where}`);
      setGalleryCount(count);
      const images = await listLocalImages().catch(() => []);
      const saved = {};
      for (const example of EXAMPLES) {
        if (images.some((img) => img && img.filename === `${example.id}.jpg`)) {
          saved[example.id] = true;
        }
      }
      setExampleSaved(saved);
    } catch (error) {
      setPhoneGallerySub('Your saved wallpapers');
      setGalleryCount(null);
      setExampleSaved({});
    }
  }, []);

  // Resolve the bundled example images once so the thumbnails can render.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        EXAMPLES.map(async (example) => [example.id, await exampleUri(example)])
      );
      if (!cancelled) {
        setExampleUrls(
          Object.fromEntries(entries.filter(([, uri]) => typeof uri === 'string' && uri))
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // First launch: seed the bundled examples into the gallery so it is never
  // empty, then refresh the counts. Runs once per install (the service keeps
  // a flag), so user-deleted examples stay deleted.
  useEffect(() => {
    let cancelled = false;
    seedExamples().then(async (result) => {
      if (!cancelled && result && result.seeded) {
        await refreshGallerySub();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshGallerySub]);

  // Writes one bundled example into the local gallery exactly like a
  // generated wallpaper. Shared by the per-tap save and "Save all".
  const persistExample = useCallback(
    async (example) => {
      const uri = exampleUrls[example.id] || (await exampleUri(example));
      if (!uri) {
        throw new Error('Could not load that example image.');
      }
      const saved = await saveLocalImage({
        localUri: uri,
        filename: `${example.id}.jpg`,
        meta: { source: PHONE_SOURCE, prompt: 'FrogPaper example wallpaper' },
      });
      if (!saved || !saved.ok) {
        throw new Error((saved && saved.message) || "Couldn't save that example.");
      }
    },
    [exampleUrls]
  );

  // One tap collects the whole set - per-tap saving felt redundant.
  const saveAllExamples = useCallback(async () => {
    if (savingAll) {
      return;
    }
    setSavingAll(true);
    setExampleNotice(null);
    let savedCount = 0;
    let lastError = null;
    try {
      for (const example of EXAMPLES) {
        if (exampleSaved[example.id]) {
          continue;
        }
        try {
          await persistExample(example);
          savedCount += 1;
        } catch (err) {
          lastError = (err && err.message) || "Couldn't save that example.";
        }
      }
      setExampleNotice(
        savedCount > 0
          ? `Saved ${savedCount} example wallpaper${savedCount === 1 ? '' : 's'} to your gallery.`
          : lastError || 'Nothing left to save.'
      );
      await refreshGallerySub();
    } finally {
      setSavingAll(false);
    }
  }, [savingAll, exampleSaved, persistExample, refreshGallerySub]);

  // ---- Example preview viewer -------------------------------------------------
  // Tapping a thumbnail opens the image full-screen with use-it actions, so
  // examples never have to be saved before they can be enjoyed.
  const viewedExample = exampleView === null ? null : EXAMPLES[exampleView];
  const viewedUri = viewedExample ? exampleUrls[viewedExample.id] : null;

  const openExample = useCallback((i) => {
    setExampleView(i);
    setExampleActionMsg(null);
  }, []);
  const closeExample = useCallback(() => setExampleView(null), []);
  const stepExample = useCallback((dir) => {
    setExampleView((i) => {
      if (i === null) {
        return i;
      }
      return Math.min(EXAMPLES.length - 1, Math.max(0, i + dir));
    });
    setExampleActionMsg(null);
  }, []);

  const runExampleAction = useCallback(
    async (fn) => {
      if (exampleBusy) {
        return;
      }
      setExampleBusy(true);
      setExampleActionMsg(null);
      try {
        const message = await fn();
        if (message) {
          setExampleActionMsg(message);
        }
      } catch (err) {
        setExampleActionMsg((err && err.message) || 'That did not work.');
      } finally {
        setExampleBusy(false);
      }
    },
    [exampleBusy]
  );

  const saveViewedToGallery = useCallback(
    () =>
      runExampleAction(async () => {
        await persistExample(viewedExample);
        await refreshGallerySub();
        return 'Saved to your gallery - find it under Browse gallery.';
      }),
    [runExampleAction, persistExample, viewedExample, refreshGallerySub]
  );

  const downloadViewed = useCallback(
    () =>
      runExampleAction(async () => {
        await saveToDevice(viewedUri, `${viewedExample.id}.jpg`);
        return Platform.OS === 'web'
          ? 'Downloaded - set it from your device settings.'
          : 'Saved to your device.';
      }),
    [runExampleAction, viewedUri, viewedExample]
  );

  const wallpaperViewed = useCallback(
    () =>
      runExampleAction(async () => {
        const result = await setAsWallpaper(viewedUri, 'home');
        return (result && result.message) || 'Wallpaper set.';
      }),
    [runExampleAction, viewedUri]
  );

  // Runs the queue once per app open, best-effort and quiet like the
  // shuffle-on-open in checkBackend below. Entries the server already refused
  // are skipped: only the explicit "Run queued" button on Generate retries those.
  const runQueueOnce = useCallback(async () => {
    if (queueRunRef.current || queueRunningRef.current) {
      return;
    }
    let pending = [];
    try {
      pending = await listQueue();
    } catch (err) {
      return;
    }
    if (pending.length === 0) {
      setQueueCount(0);
      return;
    }
    queueRunRef.current = true;
    queueRunningRef.current = true;
    setQueueNotice({ kind: 'ok', text: `Generating ${pending.length} queued wallpaper(s)...` });
    try {
      const summary = await processQueue({ includeFailed: false });
      setQueueNotice({
        kind: summary.succeeded.length > 0 ? 'ok' : 'error',
        text: describeQueueRun(summary),
      });
    } catch (err) {
      setQueueNotice({
        kind: 'error',
        text: (err && err.message) || 'Could not run the queued requests.',
      });
    } finally {
      queueRunningRef.current = false;
      await refreshQueueCount();
    }
  }, [refreshQueueCount]);

  // The merged wallpaper rotation: one call decides whether this launch is
  // due and does the work (generate/save/set or random-from-gallery). Guarded
  // so it runs at most once per app launch, however often Home re-checks.
  const runRotationOnce = useCallback(async () => {
    if (!capabilities.canSetWallpaper || rotationRanRef.current) {
      return;
    }
    rotationRanRef.current = true;

    let info;
    try {
      info = await loadRotation();
    } catch (err) {
      info = { frequency: 'off', source: 'surprise' };
    }
    if (info.frequency === 'off') {
      setRotation({ phase: 'hidden' });
      return;
    }

    // Generating takes a minute or two, so show the progress card; a gallery
    // shuffle is instant and stays quiet unless it fails.
    const generates = info.source !== 'gallery';
    if (generates) {
      setRotation({ phase: 'running' });
    }

    const result = await runOnLaunch().catch((err) => ({
      ok: false,
      acted: true,
      message: (err && err.message) || 'Could not change the wallpaper.',
    }));

    if (result.acted) {
      if (!result.ok) {
        setRotation({
          phase: 'failed',
          message: result.message,
          retryAt: typeof result.retryAt === 'number' ? result.retryAt : null,
        });
      } else if (generates) {
        setRotation({ phase: 'done' });
      } else {
        setRotation({ phase: 'hidden' });
      }
      return;
    }
    if (result.reason === 'already-run' && result.frequency === 'daily') {
      setRotation({ phase: 'already-run' });
      return;
    }
    if (result.reason === 'cooldown') {
      setRotation({
        phase: 'cooldown',
        retryAt: typeof result.retryAt === 'number' ? result.retryAt : null,
      });
      return;
    }
    setRotation({ phase: 'hidden' });
  }, []);

  const checkBackend = useCallback(async () => {
    setStatus({ state: 'checking', info: null });
    try {
      const health = await api.health();
      setStatus({ state: 'online', info: health });
      // Wallpapers queued while offline are owed to the user - run them now
      // that the backend answers (not awaited: this can take minutes, and it
      // must not wait for a wallpaper generation below).
      runQueueOnce();
      // Change the wallpaper if the rotation setting says this launch is due.
      // Best-effort and silent on success - never blocks startup.
      await runRotationOnce();
    } catch (error) {
      setStatus({ state: 'offline', info: null });
    }
  }, [runRotationOnce, runQueueOnce]);

  useEffect(() => {
    checkBackend();
    refreshQueueCount();
    refreshGallerySub();
  }, [checkBackend, refreshQueueCount, refreshGallerySub]);

  // Ask GitHub at most once a day whether a newer FrogPaper is out. Quiet,
  // best-effort and never blocks startup; the answer is remembered on the device
  // so the launch after a check is instant.
  useEffect(() => {
    let alive = true;
    refreshUpdateIfStale()
      .then(async (state) => {
        if (!alive) {
          return;
        }
        // The one-time modal: show only when the latest release differs
        // from the version the user already dismissed. The welcome
        // walkthrough takes priority - the modal would be lost behind it
        // anyway, and we never want to bother a first-time user before
        // they have seen the app. Never throws, never blocks startup.
        try {
          const seenWelcome = await hasSeenWelcome();
          if (!seenWelcome) {
            return;
          }
          const dismissed = await AsyncStorage.getItem(UPDATE_DISMISSED_KEY);
          // The update check reads GitHub releases, which carry Android APKs.
          // iOS updates come from the App Store, so the prompt is Android-only.
          if (Platform.OS === 'android' && shouldPromptUpdate(state, dismissed)) {
            setUpdateModal({
              latest: state.latest,
              url: typeof state.url === 'string' ? state.url : RELEASES_URL,
              apkUrl: typeof state.apkUrl === 'string' ? state.apkUrl : null,
              apkSize: Number.isFinite(state.apkSize) ? state.apkSize : null,
            });
          }
        } catch (err) {
          // best-effort: never block the screen on this
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // "Get update" downloads and installs the APK right here on Android; every
  // other path (no APK asset, non-Android, a failed download) opens the
  // GitHub release page in the device browser instead. We persist the
  // dismissed version before either path so the modal cannot come back on
  // the next launch even if the user never returns to the app.
  const [updateBusy, setUpdateBusy] = useState(false);
  const getUpdate = useCallback(async () => {
    const target = updateModal;
    if (!target || updateBusy) {
      return;
    }
    try {
      await AsyncStorage.setItem(UPDATE_DISMISSED_KEY, target.latest);
    } catch (err) {
      // best-effort - if the write fails the user just sees the modal again
    }
    const openPage = () => {
      const url = target.url || RELEASES_URL;
      Linking.openURL(url).catch(() => {
        // Silently ignore - the device may not have a browser configured.
        // The release URL is in the modal body so the user can type it.
      });
    };
    if (apkInstallSupported() && target.apkUrl) {
      setUpdateBusy(true);
      try {
        const result = await installUpdate(target);
        setUpdateModal(null);
        if (!result.ok) {
          // In-app install could not complete - the release page is the
          // honest fallback either way.
          openPage();
        }
      } finally {
        setUpdateBusy(false);
      }
      return;
    }
    setUpdateModal(null);
    openPage();
  }, [updateModal, updateBusy]);

  // "Later" persists the dismissed version and closes the modal. The same
  // version will not re-prompt; a newer one will, via shouldPromptUpdate's
  // string comparison in the effect above.
  const dismissUpdate = useCallback(async () => {
    const target = updateModal;
    setUpdateModal(null);
    if (!target) {
      return;
    }
    try {
      await AsyncStorage.setItem(UPDATE_DISMISSED_KEY, target.latest);
    } catch (err) {
      // best-effort - see getUpdate above
    }
  }, [updateModal]);

  useFocusEffect(
    useCallback(() => {
      refreshQueueCount(); // the user may have queued a prompt on Generate
      refreshGallerySub(); // and may have imported wallpapers from the SD card
      return () => {};
    }, [refreshQueueCount, refreshGallerySub])
  );


  const online = status.state === 'online';
  const checking = status.state === 'checking';
  // Plain-words status line. The server URL, image count and backend version
  // that used to sit here now live in Settings (Connection and About).
  const serverCount =
    status.info && typeof status.info.images_count === 'number' ? status.info.images_count : null;
  const onlineDetail =
    serverCount === null
      ? 'Ready to make wallpapers.'
      : serverCount === 1
        ? '1 wallpaper ready to browse.'
        : `${serverCount} wallpapers ready to browse.`;

  const actions = [
    {
      label: 'Generate a wallpaper',
      sub: 'Turn a text prompt into art',
      onPress: () => navigation.navigate('Generate'),
    },
    {
      label: 'Browse gallery',
      sub:
        phoneGallerySub !== null
          ? phoneGallerySub
          : status.info && status.info.images_count !== undefined
            ? `${status.info.images_count} wallpapers on the server`
            : 'Your saved wallpapers',
      onPress: () => navigation.navigate('Gallery'),
    },
    // One-tap random wallpaper needs the OS wallpaper API, which only Android
    // exposes - the card is hidden on iOS.
    ...(capabilities.canSetWallpaper
      ? [
          {
            label: 'New wallpaper now',
            sub: shuffleNotice || 'Set a random wallpaper from your gallery',
            onPress: shuffleNow,
          },
        ]
      : []),
  ];

  // The example card stays up while the gallery holds nothing but unsaved
  // examples - so tapping one no longer hides the other three. It disappears
  // for good once every sample is collected or any real wallpaper arrives.
  const savedExampleCount = Object.keys(exampleSaved).length;
  const showExamples =
    galleryCount !== null &&
    savedExampleCount < EXAMPLES.length &&
    galleryCount === savedExampleCount;

  const actionCards = (
    <View style={[styles.actionList, isDesktop && styles.actionListDesktop]}>
      {actions.map((action) => (
        <ActionCard
          key={action.label}
          action={action}
          style={[styles.actionCard, isDesktop && styles.actionCardDesktop]}
        />
      ))}
    </View>
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        isDesktop && styles.contentDesktop,
        { paddingBottom: insets.bottom + spacing.xl },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={checking}
          onRefresh={checkBackend}
          tintColor={colors.accent}
        />
      }
    >
      <View style={[styles.hero, isDesktop && styles.heroDesktop]}>
        <Image
          source={require('../../assets/mascot.png')}
          style={[styles.heroMascot, isDesktop && styles.heroMascotDesktop]}
          resizeMode="contain"
        />
        <Text style={[styles.heroTitle, isDesktop && styles.heroTitleDesktop]}>FrogPaper</Text>
        <Text style={styles.heroTagline}>
          {Platform.OS === 'web' ? 'AI wallpaper studio' : 'AI wallpaper studio for your phone'}
        </Text>
      </View>

      {isDesktop ? (
        <View style={[styles.statusBar, !online && !checking && styles.statusCardOffline]}>
          {checking ? (
            <ActivityIndicator color={colors.accent} size="small" />
          ) : (
            <View style={[styles.dot, online ? styles.dotOnline : styles.dotOffline]} />
          )}
          <Text style={styles.statusBarText} numberOfLines={1}>
            {checking
              ? 'Waking the server...'
              : online
                ? `Server is awake - ${onlineDetail}`
                : 'Server is napping - could not reach the server.'}
          </Text>
          {!checking && !online && (
            <Pressable
              style={styles.retryButtonInline}
              onPress={checkBackend}
              accessibilityRole="button"
              accessibilityLabel="Try again"
            >
              <Text style={styles.retryButtonText}>Try again</Text>
            </Pressable>
          )}
        </View>
      ) : (
      <View style={[styles.statusCard, !online && styles.statusCardOffline]}>
        {checking ? (
          <>
            <ActivityIndicator color={colors.accent} />
            <View style={styles.statusTextWrap}>
              <Text style={styles.statusText}>Waking the server...</Text>
              <Text style={styles.statusDetail}>
                This can take up to a minute when it has been idle.
              </Text>
            </View>
          </>
        ) : (
          <>
            <View style={[styles.dot, online ? styles.dotOnline : styles.dotOffline]} />
            <View style={styles.statusTextWrap}>
              <Text style={styles.statusText}>{online ? 'Server is awake' : 'Server is napping'}</Text>
              <Text style={styles.statusDetail}>
                {online
                  ? onlineDetail
                  : 'Could not reach the server. Check your connection, then try again.'}
              </Text>
              {!online && (
                <Pressable
                  style={styles.retryButton}
                  onPress={checkBackend}
                  accessibilityRole="button"
                  accessibilityLabel="Try again"
                >
                  <Text style={styles.retryButtonText}>Try again</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </View>
      )}

      {isDesktop && actionCards}

      {showExamples && (
        <View style={styles.exampleCard}>
          <Text style={styles.exampleTitle}>Try an example</Text>
          <Text style={styles.exampleSub}>
            {savedExampleCount > 0
              ? `${savedExampleCount} of ${EXAMPLES.length} saved - tap one to preview it.`
              : 'Tap a sample to preview it - save or set the ones you like.'}
          </Text>
          <View style={styles.exampleRow}>
            {EXAMPLES.map((example, i) => (
              <Pressable
                key={example.id}
                style={styles.exampleThumbWrap}
                onPress={() => openExample(i)}
                accessibilityRole="button"
                accessibilityLabel="Preview example wallpaper"
              >
                {exampleUrls[example.id] ? (
                  <Image
                    source={{ uri: exampleUrls[example.id] }}
                    style={styles.exampleThumb}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={[styles.exampleThumb, styles.exampleThumbLoading]} />
                )}
                {exampleSaved[example.id] ? (
                  <View style={styles.exampleThumbOverlay}>
                    <Text style={styles.exampleThumbDone}>{'\u2713'}</Text>
                  </View>
                ) : null}
              </Pressable>
            ))}
          </View>
          <Pressable
            style={[styles.exampleSaveAll, savingAll && styles.exampleSaveAllDisabled]}
            onPress={saveAllExamples}
            disabled={savingAll}
            accessibilityRole="button"
            accessibilityLabel="Save all example wallpapers to the gallery"
          >
            <Text style={styles.exampleSaveAllText}>
              {savingAll ? 'Saving...' : `Save all ${EXAMPLES.length} to gallery`}
            </Text>
          </Pressable>
          {exampleNotice !== null && (
            <Text style={styles.exampleNotice}>{exampleNotice}</Text>
          )}
        </View>
      )}

      {queueCount > 0 && (
        <View style={styles.queueCard}>
          <Text style={styles.queueCountText}>
            {queueCount} waiting to generate
          </Text>
          <Text style={styles.queueSubText}>
            Saved on this device from an offline session. They run while the app is open -
            tap "Run queued" on the Generate screen to retry now.
          </Text>
        </View>
      )}

      {queueNotice !== null && (
        <Text
          style={[
            styles.notice,
            queueNotice.kind === 'error' ? styles.noticeError : null,
          ]}
        >
          {queueNotice.text}
        </Text>
      )}

      {rotation.phase !== 'hidden' && (
        <View style={[styles.dailyCard, rotation.phase === 'failed' && styles.dailyCardFailed]}>
          {rotation.phase === 'running' ? (
            <>
              <ActivityIndicator color={colors.accent} />
              <View style={styles.statusTextWrap}>
                <Text style={styles.dailyTitle}>Painting your new wallpaper...</Text>
                <Text style={styles.dailySub}>
                  The cloud is creating a fresh wallpaper and setting it for you. This can
                  take a minute or two.
                </Text>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.dailyEmoji}>
                {rotation.phase === 'done' || rotation.phase === 'already-run'
                  ? '\u2705'
                  : rotation.phase === 'cooldown'
                    ? '\u23F3'
                    : '\u26A0\uFE0F'}
              </Text>
              <View style={styles.statusTextWrap}>
                <Text style={styles.dailyTitle}>
                  {rotation.phase === 'done'
                    ? 'Your new wallpaper is set!'
                    : rotation.phase === 'already-run'
                      ? "Today's wallpaper is already set"
                      : rotation.phase === 'cooldown'
                        ? 'Wallpaper change hit a snag'
                        : 'Could not change the wallpaper'}
                </Text>
                <Text style={styles.dailySub}>
                  {rotation.phase === 'done'
                    ? 'FrogPaper changed it automatically on this launch.'
                    : rotation.phase === 'already-run'
                      ? 'FrogPaper changes it once a day - come back tomorrow.'
                      : rotation.phase === 'cooldown'
                        ? retryAfterText(rotation.retryAt)
                        : rotation.message
                          ? `${rotation.message}${retryAfterText(rotation.retryAt, 'Retrying after ')}`
                          : `Check your connection and try again.${retryAfterText(rotation.retryAt, ' Retrying after ')}`}
                </Text>
              </View>
            </>
          )}
        </View>
      )}

      {!isDesktop && actionCards}

      {/* Pull-to-refresh is a touch gesture - meaningless on web, where the
          backend check re-runs on focus anyway. */}
      {Platform.OS !== 'web' && (
        <Text style={styles.footer}>Pull down to re-check the backend connection.</Text>
      )}

      {/* Bundled-example preview: full-screen image with use-it actions, so a
          sample can be enjoyed without ever touching the gallery. */}
      <Modal
        visible={exampleView !== null}
        transparent
        animationType="fade"
        onRequestClose={closeExample}
      >
        <View style={styles.exampleViewerBackdrop}>
          {viewedUri ? (
            <Image
              source={{ uri: viewedUri }}
              style={styles.exampleViewerImage}
              resizeMode="contain"
            />
          ) : (
            <ActivityIndicator color={colors.text} />
          )}
          <Pressable
            style={styles.exampleViewerClose}
            onPress={closeExample}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close preview"
          >
            <Text style={styles.exampleViewerCloseText}>{'\u2715'}</Text>
          </Pressable>
          <Text style={styles.exampleViewerPos}>
            {exampleView !== null ? `${exampleView + 1} / ${EXAMPLES.length}` : ''}
          </Text>
          <Pressable
            style={[styles.exampleViewerNav, styles.exampleViewerNavLeft, exampleView === 0 && styles.exampleViewerNavDisabled]}
            onPress={() => stepExample(-1)}
            disabled={exampleView === 0}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Previous example"
          >
            <Text style={styles.exampleViewerNavText}>{'\u2039'}</Text>
          </Pressable>
          <Pressable
            style={[styles.exampleViewerNav, styles.exampleViewerNavRight, exampleView === EXAMPLES.length - 1 && styles.exampleViewerNavDisabled]}
            onPress={() => stepExample(1)}
            disabled={exampleView === EXAMPLES.length - 1}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Next example"
          >
            <Text style={styles.exampleViewerNavText}>{'\u203A'}</Text>
          </Pressable>
          <View style={styles.exampleViewerBar}>
            {exampleActionMsg !== null && (
              <Text style={styles.exampleViewerMsg}>{exampleActionMsg}</Text>
            )}
            <View style={styles.exampleViewerButtons}>
              <Pressable
                style={[styles.exampleViewerButton, (exampleBusy || (viewedExample && exampleSaved[viewedExample.id])) && styles.exampleViewerButtonDisabled]}
                onPress={saveViewedToGallery}
                disabled={exampleBusy || !viewedUri || (viewedExample && exampleSaved[viewedExample.id] !== undefined)}
                accessibilityRole="button"
              >
                <Text style={styles.exampleViewerButtonText}>
                  {viewedExample && exampleSaved[viewedExample.id] ? 'In gallery \u2713' : 'Save to gallery'}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.exampleViewerButton, (exampleBusy || !viewedUri) && styles.exampleViewerButtonDisabled]}
                onPress={downloadViewed}
                disabled={exampleBusy || !viewedUri}
                accessibilityRole="button"
              >
                <Text style={styles.exampleViewerButtonText}>
                  {Platform.OS === 'web' ? 'Download' : 'Save to device'}
                </Text>
              </Pressable>
              {capabilities.canSetWallpaper && (
                <Pressable
                  style={[styles.exampleViewerButton, (exampleBusy || !viewedUri) && styles.exampleViewerButtonDisabled]}
                  onPress={wallpaperViewed}
                  disabled={exampleBusy || !viewedUri}
                  accessibilityRole="button"
                >
                  <Text style={styles.exampleViewerButtonText}>Set as wallpaper</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* The one-time-per-release update prompt. The buttons persist the
          dismissed version before the modal closes; "Get update" is the
          only path that opens the browser. */}
      <Modal
        visible={updateModal !== null}
        transparent
        animationType="fade"
        onRequestClose={dismissUpdate}
      >
        <View style={styles.updateModalOverlay}>
          <View style={styles.updateModalCard}>
            <Text style={styles.updateModalTitle}>
              FrogPaper {updateModal ? updateModal.latest : ''} is available
            </Text>
            <Text style={styles.updateModalBody}>
              A new release is ready to install - tap Get update to download
              and install it right here, or Later to keep this version.
              FrogPaper will remind you the next time a newer release ships.
            </Text>
            <View style={styles.updateModalButtons}>
              <Pressable style={styles.updateModalLater} onPress={dismissUpdate} disabled={updateBusy}>
                <Text style={styles.updateModalLaterText}>Later</Text>
              </Pressable>
              <Pressable style={styles.updateModalGet} onPress={getUpdate} disabled={updateBusy}>
                <Text style={styles.updateModalGetText}>
                  {updateBusy ? 'Downloading…' : 'Get update'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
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
    width: '100%',
    maxWidth: 1100,
    alignSelf: 'center',
  },
  hero: {
    alignItems: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.xl,
  },
  heroDesktop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
  },
  heroMascotDesktop: {
    width: 34,
    height: 54,
    marginBottom: 0,
  },
  heroTitleDesktop: {
    fontSize: 26,
  },
  // The frog mascot replaces the old "FP" tile. Fixed box + contain so the
  // tall artwork never distorts.
  heroMascot: {
    width: 76,
    height: 120,
    marginBottom: spacing.md,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  statusBarText: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  retryButtonInline: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  heroTitle: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '800',
  },
  heroTagline: {
    color: colors.muted,
    fontSize: 15,
    marginTop: spacing.xs,
  },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.accentDim,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.md,
  },
  statusCardOffline: {
    borderColor: colors.danger,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  dotOnline: {
    backgroundColor: colors.accent,
  },
  dotOffline: {
    backgroundColor: colors.danger,
  },
  statusTextWrap: {
    flex: 1,
  },
  statusText: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  statusDetail: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  // Shown inside the status card only when the server could not be reached.
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: spacing.sm,
  },
  retryButtonText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '700',
  },
  queueCard: {
    backgroundColor: colors.card,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  queueCountText: {
    color: colors.warn,
    fontSize: 15,
    fontWeight: '700',
  },
  queueSubText: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  exampleCard: {
    backgroundColor: colors.card,
    borderColor: colors.accentDim,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  exampleTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  exampleSub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
    marginBottom: spacing.sm,
  },
  exampleRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  exampleThumbWrap: {
    flex: 1,
  },
  exampleThumb: {
    width: '100%',
    aspectRatio: 9 / 16,
    borderRadius: radii.sm,
    backgroundColor: colors.control,
  },
  exampleThumbLoading: {
    opacity: 0.4,
  },
  exampleThumbOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: radii.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exampleSaveAll: {
    alignSelf: 'flex-start',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginTop: spacing.sm,
  },
  exampleSaveAllDisabled: {
    opacity: 0.5,
  },
  exampleSaveAllText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '700',
  },
  exampleThumbDone: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  exampleNotice: {
    color: colors.accent,
    fontSize: 13,
    marginTop: spacing.sm,
  },
  // ---- Example preview viewer ----
  exampleViewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exampleViewerImage: {
    width: '100%',
    height: '100%',
  },
  exampleViewerClose: {
    position: 'absolute',
    top: 48,
    right: 20,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exampleViewerCloseText: {
    color: colors.onImage,
    fontSize: 18,
    lineHeight: 22,
  },
  exampleViewerPos: {
    position: 'absolute',
    top: 56,
    left: 0,
    right: 0,
    textAlign: 'center',
    color: colors.onImage,
    fontSize: 13,
    fontWeight: '700',
  },
  exampleViewerNav: {
    position: 'absolute',
    top: '50%',
    marginTop: -18,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exampleViewerNavLeft: {
    left: 16,
  },
  exampleViewerNavRight: {
    right: 16,
  },
  exampleViewerNavDisabled: {
    opacity: 0.3,
  },
  exampleViewerNavText: {
    color: colors.onImage,
    fontSize: 26,
    lineHeight: 30,
    marginTop: -2,
  },
  exampleViewerBar: {
    position: 'absolute',
    bottom: 32,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  exampleViewerMsg: {
    color: colors.onImage,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  exampleViewerButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  exampleViewerButton: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderColor: 'rgba(255,255,255,0.4)',
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  exampleViewerButtonDisabled: {
    opacity: 0.4,
  },
  exampleViewerButtonText: {
    color: colors.onImage,
    fontSize: 13,
    fontWeight: '700',
  },
  dailyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.accentDim,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.md,
  },
  dailyCardFailed: {
    borderColor: colors.warn,
  },
  dailyEmoji: {
    fontSize: 22,
  },
  dailyTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  dailySub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  actionList: {
    gap: spacing.md,
  },
  actionListDesktop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: spacing.lg,
  },
  actionCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.lg,
  },
  actionCardDesktop: {
    flex: 1,
    minWidth: 280,
  },
  actionCardHover: {
    borderColor: colors.accent,
  },
  actionLabel: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  actionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  actionSub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: spacing.xs,
  },
  notice: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    marginTop: spacing.md,
  },
  noticeError: {
    color: colors.danger,
  },
  footer: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  // One-time update prompt: dimmed full-screen overlay with a centred card.
  // Mirrors the theme the rest of Home uses (card background, accent for
  // the primary action, muted text) so the modal reads as part of the app.
  updateModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  updateModalCard: {
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    borderColor: colors.accentDim,
    borderWidth: 1,
    padding: spacing.lg,
    width: '100%',
    maxWidth: 380,
  },
  updateModalTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginBottom: spacing.sm,
  },
  updateModalBody: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
  updateModalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  updateModalLater: {
    backgroundColor: colors.cardAlt,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  updateModalLaterText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  updateModalGet: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  updateModalGetText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '800',
  },
}));