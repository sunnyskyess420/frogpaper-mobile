// Detail - full info and actions for a single gallery image.
// Gestures: swipe left/right to flip between images. Pinch with two
// fingers opens a full-screen zoom viewer: pinch to zoom, drag to pan
// while zoomed, double-tap toggles 2x. Close with the Close button or Back.

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import api from '../services/api';
import { loadGalleryFilenames } from '../services/galleryCache';
import { deleteLocalImage, listLocalImages } from '../services/localGallery';
import { isImageFavorite, toggleImageFavorite } from '../services/imageFavorites';
import WallpaperImage from '../components/WallpaperImage';
import ProviderFallbackNotice from '../components/ProviderFallbackNotice';
import TextOverlaySheet from '../components/TextOverlaySheet';
import { applyTextOverlay } from '../services/textOverlay';
import {
  MAX_TAG_LENGTH,
  cleanTag,
  loadTagMap,
  saveImageTags,
  tagsFor,
} from '../services/imageTags';
import { providerFromFilename, providerLabel } from '../services/providerInfo';
import { capabilities, setAsWallpaper } from '../services/deviceMedia';
import { saveWallpaper } from '../services/saveTarget';
import { shareWallpaper } from '../services/share';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';

function formatBytes(bytes) {
  if (bytes === undefined || bytes === null) {
    return '-';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const SOURCE_LABELS = {
  generated: 'Generated with AI',
  uploaded: 'Uploaded by you',
  imported: 'Added to gallery',
  phone: Platform.OS === 'web' ? 'Kept in this browser' : 'Kept on this phone',
};

// The surface a "Set as wallpaper" action paints. The native build maps these
// to Android's home / lock / both flags; an older build sets the home screen.
const WALLPAPER_TARGETS = [
  { id: 'home', label: 'Home screen' },
  { id: 'lock', label: 'Lock screen' },
  { id: 'both', label: 'Both' },
];
const TARGET_LABEL = { home: 'home screen', lock: 'lock screen', both: 'home and lock screen' };

const MAX_SCALE = 5;
const IMAGE_HEIGHT = 420;

function touchDistance(touches) {
  const a = touches[0];
  const b = touches[1];
  if (!a || !b) return 0;
  const dx = a.pageX - b.pageX;
  const dy = a.pageY - b.pageY;
  const d = Math.sqrt(dx * dx + dy * dy);
  return Number.isFinite(d) ? d : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export default function DetailScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const startFilename = route.params?.filename;
  // The Generate screen pushes straight here after a successful generation. It
  // hands over the fallback reason the result card would have shown, plus a
  // nonce so repeat generations still hand off cleanly.
  const fromGeneration = route.params?.fromGeneration === true;
  const generatedFilename = fromGeneration ? route.params?.filename || null : null;
  const generatedFallbackFrom = fromGeneration ? route.params?.fallbackFrom || null : null;
  const generatedFallbackReason = fromGeneration ? route.params?.fallbackReason || null : null;
  // Opened from the phone's own gallery: every detail comes from the local file
  // and its sidecar, and the server is never asked about it.
  const isLocal = route.params?.local === true;

  // --- Gallery neighbors (for swiping between images) ----------------------
  const [filenames, setFilenames] = useState(startFilename ? [startFilename] : []);
  const [index, setIndex] = useState(0);
  // Phone-gallery mode: descriptors for the local store; null until the first
  // scan finishes. Bumping reloadKey re-scans after a delete.
  const [localFiles, setLocalFiles] = useState(isLocal ? null : []);
  const [reloadKey, setReloadKey] = useState(0);
  const filename = filenames[index] || startFilename;
  const filenamesRef = useRef(filenames);
  filenamesRef.current = filenames;

  useEffect(() => {
    let alive = true;
    (async () => {
      if (isLocal) {
        const files = await listLocalImages();
        if (!alive) return;
        setLocalFiles(files);
        const names = files.map((file) => file.filename);
        const list = names.length > 0 ? names : startFilename ? [startFilename] : [];
        setFilenames(list);
        const localIndex = list.indexOf(startFilename);
        setIndex(localIndex >= 0 ? localIndex : 0);
        return;
      }
      try {
        // Same list the gallery shows, so swiping also works offline (it falls
        // back to the copy saved on this phone).
        const list = await loadGalleryFilenames({ limit: 200 });
        if (!alive || list.length === 0) return;
        const idx = list.indexOf(startFilename);
        if (idx >= 0) {
          setFilenames(list);
          setIndex(idx);
        }
      } catch (err) {
        // Neighbor list is optional - swiping just stays single-image.
      }
    })();
    return () => {
      alive = false;
    };
  }, [startFilename, isLocal, reloadKey]);

  const canSwipe = filenames.length > 1;
  const canSwipeRef = useRef(canSwipe);
  canSwipeRef.current = canSwipe;

  const goNext = useCallback(() => {
    setIndex((i) => Math.min(filenamesRef.current.length - 1, i + 1));
  }, []);
  const goPrev = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1));
  }, []);

  // --- Detail data -----------------------------------------------------------
  // The remote path keeps its own state; in phone-gallery mode `detail` below is
  // derived from the local file instead and the server is never contacted.
  const [remoteDetail, setRemoteDetail] = useState(null);
  const [remoteLoading, setRemoteLoading] = useState(true);
  const [remoteError, setRemoteError] = useState(null);
  // A failed delete, shown the same way whichever source is in play.
  const [actionError, setActionError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [copiedSeed, setCopiedSeed] = useState(false);
  // ★ state for the picture on screen, and which surface "Set as wallpaper"
  // paints. Both follow a swipe to a neighbour / a re-open.
  const [favorite, setFavorite] = useState(false);
  const [wallpaperTarget, setWallpaperTarget] = useState('home');
  // The "Add text" sheet and its in-flight render.
  const [textSheetOpen, setTextSheetOpen] = useState(false);
  const [textBusy, setTextBusy] = useState(false);
  // Tags editor: the same store the Gallery's tag sheet writes to.
  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [imageTags, setImageTags] = useState([]);
  const [tagDraft, setTagDraft] = useState('');
  const [tagBusy, setTagBusy] = useState(false);
  // The gallery long-press sheet can deep-link straight into the overlay
  // sheet; consumed once so a re-render never re-opens it.
  const overlayParamSeen = useRef(false);

  // --- Full-screen zoom viewer (Modal) ----------------------------------------
  // Animated values are native-driven, so panning never jitters.
  const [viewerVisible, setViewerVisible] = useState(false);

  const scaleAv = useRef(new Animated.Value(1)).current;
  const transX = useRef(new Animated.Value(0)).current;
  const transY = useRef(new Animated.Value(0)).current;
  const lastScale = useRef(1);
  const lastTrans = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const s = scaleAv.addListener(({ value }) => {
      lastScale.current = value;
    });
    const tx = transX.addListener(({ value }) => {
      lastTrans.current.x = value;
    });
    const ty = transY.addListener(({ value }) => {
      lastTrans.current.y = value;
    });
    return () => {
      scaleAv.removeListener(s);
      transX.removeListener(tx);
      transY.removeListener(ty);
    };
  }, [scaleAv, transX, transY]);

  const openViewer = useCallback(() => {
    scaleAv.stopAnimation();
    transX.stopAnimation();
    transY.stopAnimation();
    scaleAv.setValue(1);
    transX.setValue(0);
    transY.setValue(0);
    lastScale.current = 1;
    lastTrans.current = { x: 0, y: 0 };
    setViewerVisible(true);
  }, [scaleAv, transX, transY]);

  const closeViewer = useCallback(() => {
    setViewerVisible(false);
    scaleAv.stopAnimation();
    transX.stopAnimation();
    transY.stopAnimation();
    scaleAv.setValue(1);
    transX.setValue(0);
    transY.setValue(0);
    lastScale.current = 1;
    lastTrans.current = { x: 0, y: 0 };
  }, [scaleAv, transX, transY]);

  // Arrow navigation inside the zoom viewer: reset the zoom/pan first so the
  // next image always opens fit-to-screen, then flip.
  const viewerGo = useCallback(
    (dir) => {
      scaleAv.stopAnimation();
      transX.stopAnimation();
      transY.stopAnimation();
      scaleAv.setValue(1);
      transX.setValue(0);
      transY.setValue(0);
      lastScale.current = 1;
      lastTrans.current = { x: 0, y: 0 };
      if (dir > 0) {
        goNext();
      } else {
        goPrev();
      }
    },
    [scaleAv, transX, transY, goNext, goPrev]
  );

  const pinchBase = useRef({ dist: 0, scale: 1 });
  const panBase = useRef({ x: 0, y: 0 });
  const isPinching = useRef(false);
  const didPinch = useRef(false);
  const tapStart = useRef({ x: 0, y: 0, t: 0 });
  const viewerLastTap = useRef(0);

  // Web has no pinch gesture: the on-screen +/- buttons drive the same
  // animated values the pinch writes, so zooming feels identical.
  const zoomBy = useCallback(
    (factor) => {
      const next = clamp(lastScale.current * factor, 1, MAX_SCALE);
      scaleAv.stopAnimation();
      scaleAv.setValue(next);
      lastScale.current = next;
      if (next <= 1) {
        transX.stopAnimation();
        transY.stopAnimation();
        transX.setValue(0);
        transY.setValue(0);
        lastTrans.current = { x: 0, y: 0 };
      }
    },
    [scaleAv, transX, transY]
  );

  // Viewer gestures: pinch zooms (never closes), drag pans while zoomed,
  // double-tap toggles 2x. Exit = Close button or Android back button.
  const viewerResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,

        onPanResponderGrant: (evt) => {
          didPinch.current = false;
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            isPinching.current = true;
            didPinch.current = true;
            pinchBase.current = {
              dist: touchDistance(touches),
              scale: lastScale.current,
            };
          } else {
            isPinching.current = false;
            panBase.current = { x: lastTrans.current.x, y: lastTrans.current.y };
            tapStart.current = {
              x: evt.nativeEvent.pageX,
              y: evt.nativeEvent.pageY,
              t: Date.now(),
            };
          }
        },

        onPanResponderMove: (evt, g) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            if (!isPinching.current) {
              isPinching.current = true;
              didPinch.current = true;
              pinchBase.current = {
                dist: touchDistance(touches),
                scale: lastScale.current,
              };
              return;
            }
            const dist = touchDistance(touches);
            if (pinchBase.current.dist > 0) {
              const next = clamp(
                pinchBase.current.scale * (dist / pinchBase.current.dist),
                1,
                MAX_SCALE
              );
              if (Number.isFinite(next)) {
                scaleAv.setValue(next);
                lastScale.current = next;
              }
            }
          } else {
            if (isPinching.current) {
              isPinching.current = false;
              panBase.current = { x: lastTrans.current.x, y: lastTrans.current.y };
              return;
            }
            // Pan only while zoomed, so the image never drifts at 1x.
            if (lastScale.current > 1.05) {
              const nx = panBase.current.x + g.dx;
              const ny = panBase.current.y + g.dy;
              transX.setValue(nx);
              transY.setValue(ny);
              lastTrans.current = { x: nx, y: ny };
            }
          }
        },

        onPanResponderRelease: (evt, g) => {
          const pinching = didPinch.current;
          isPinching.current = false;
          // If a pinch ended back near 1x, re-center the image (never close).
          if (lastScale.current <= 1.05) {
            Animated.spring(scaleAv, { toValue: 1, useNativeDriver: false, friction: 8 }).start(({ finished }) => {
              if (finished) {
                lastScale.current = 1;
                lastTrans.current = { x: 0, y: 0 };
              }
            });
            Animated.spring(transX, { toValue: 0, useNativeDriver: false, friction: 8 }).start();
            Animated.spring(transY, { toValue: 0, useNativeDriver: false, friction: 8 }).start();
          }
          // Double-tap toggles zoom.
          const moveX = Math.abs((evt.nativeEvent.pageX || 0) - (tapStart.current?.x ?? 0));
          const moveY = Math.abs((evt.nativeEvent.pageY || 0) - (tapStart.current?.y ?? 0));
          const quick = Date.now() - (tapStart.current?.t ?? 0) < 250;
          if (!pinching && quick && moveX < 15 && moveY < 15) {
            const now = Date.now();
            if (now - viewerLastTap.current < 280) {
              viewerLastTap.current = 0;
              if (lastScale.current > 1.3) {
                Animated.spring(scaleAv, { toValue: 1, useNativeDriver: false, friction: 8 }).start(({ finished }) => {
                  if (finished) {
                    lastScale.current = 1;
                    lastTrans.current = { x: 0, y: 0 };
                  }
                });
                Animated.spring(transX, { toValue: 0, useNativeDriver: false, friction: 8 }).start();
                Animated.spring(transY, { toValue: 0, useNativeDriver: false, friction: 8 }).start();
              } else {
                Animated.spring(scaleAv, { toValue: 2, useNativeDriver: false, friction: 8 }).start(({ finished }) => {
                  if (finished) {
                    lastScale.current = 2;
                  }
                });
              }
            } else {
              viewerLastTap.current = now;
            }
          }
        },

        onPanResponderTerminate: () => {
          isPinching.current = false;
        },
      }),
    [scaleAv, transX, transY, closeViewer]
  );

  // Inline image gestures: swipe to flip; two-finger pinch opens the viewer.
  // Taps deliberately do NOTHING here (no accidental fullscreen opens).
  const swipeDone = useRef(false);

  const inlineResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (evt) => evt.nativeEvent.touches.length >= 2,
        onMoveShouldSetPanResponder: (evt, g) =>
          canSwipeRef.current &&
          Math.abs(g.dx) > 12 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderTerminationRequest: () => true,

        onPanResponderGrant: (evt) => {
          swipeDone.current = false;
          if (evt.nativeEvent.touches.length >= 2) {
            openViewer();
          }
        },
        onPanResponderMove: (evt, g) => {
          if (evt.nativeEvent.touches.length >= 2) return;
          if (!swipeDone.current) {
            if (g.dx < -60 && Math.abs(g.dy) < 40) {
              swipeDone.current = true;
              goNext();
            } else if (g.dx > 60 && Math.abs(g.dy) < 40) {
              swipeDone.current = true;
              goPrev();
            }
          }
        },
        onPanResponderRelease: () => {},
      }),
    [openViewer, goNext, goPrev]
  );

  const load = useCallback(async () => {
    setRemoteLoading(true);
    setRemoteError(null);
    try {
      const response = await api.imageDetail(filename);
      setRemoteDetail(response.image);
    } catch (err) {
      setRemoteError(err.message || 'Could not load image details.');
    } finally {
      setRemoteLoading(false);
    }
  }, [filename]);

  useEffect(() => {
    if (isLocal) {
      return; // a phone-gallery image has no server metadata to fetch
    }
    load();
  }, [isLocal, load]);

  // Everything the render below reads, from whichever source is in play.
  const localEntry = useMemo(
    () =>
      isLocal && localFiles
        ? localFiles.find((file) => file.filename === filename) || null
        : null,
    [isLocal, localFiles, filename]
  );
  const localUri = isLocal && localEntry ? localEntry.uri : null;

  const detail = useMemo(() => {
    if (!isLocal) {
      return remoteDetail;
    }
    if (!localEntry) {
      return null;
    }
    const meta = localEntry.meta || {};
    return {
      filename: localEntry.filename,
      source: localEntry.source,
      width: localEntry.width,
      height: localEntry.height,
      size_bytes: localEntry.size,
      created_at: localEntry.mtime ? new Date(localEntry.mtime).toISOString() : null,
      seed: meta.seed === undefined || meta.seed === null ? undefined : meta.seed,
      prompt: typeof meta.prompt === 'string' ? meta.prompt : null,
      negative_prompt: typeof meta.negativePrompt === 'string' ? meta.negativePrompt : null,
    };
  }, [isLocal, localEntry, remoteDetail]);

  const loading = isLocal ? localFiles === null : remoteLoading;
  const error = isLocal
    ? actionError ||
      (localFiles !== null && !localEntry
        ? Platform.OS === 'web'
          ? 'This wallpaper is no longer in this browser.'
          : 'This wallpaper is no longer on this phone.'
        : null)
    : remoteError || actionError;

  // "Generate again" only makes sense with a stored prompt; without one the
  // button is hidden rather than offered and then refused.
  const canGenerateAgain =
    fromGeneration &&
    !!detail &&
    typeof detail.prompt === 'string' &&
    detail.prompt.trim().length >= 3;

  // Swiping to another image clears a delete error left over from the last one.
  useEffect(() => {
    setActionError(null);
  }, [filename]);

  // A fresh generation handoff (new nonce) starts this screen clean: a save
  // notice left over from a previous image must not read as belonging to this
  // one.
  useEffect(() => {
    setNotice(null);
  }, [route.params?.generationNonce]);

  // ?openOverlay=true (from the gallery long-press sheet) opens the text
  // sheet once, as soon as there is an image to work on.
  useEffect(() => {
    if (route.params?.openOverlay === true && !overlayParamSeen.current) {
      overlayParamSeen.current = true;
      setTextSheetOpen(true);
    }
  }, [route.params?.openOverlay]);

  // Read this image's star whenever the visible picture changes (including a
  // swipe to a neighbour), and expose the toggle.
  useEffect(() => {
    let alive = true;
    isImageFavorite(filename)
      .then((value) => {
        if (alive) setFavorite(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [filename]);

  const toggleFavorite = async () => {
    try {
      const { favorite: next } = await toggleImageFavorite(filename);
      setFavorite(next);
    } catch (err) {
      // starring is best-effort - never block the screen over it
    }
  };

  const doSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      // Honours the Save location setting - gallery or the chosen SD folder.
      // A phone-gallery image is saved from its own file; a server image from
      // its URL.
      const result = await saveWallpaper(
        isLocal && localUri ? localUri : api.imageUrl(filename),
        filename
      );
      setNotice({
        kind: result.ok ? 'ok' : 'error',
        text: result.message,
      });
    } catch (err) {
      setNotice({ kind: 'error', text: err.message || 'Could not save the image.' });
    } finally {
      setSaving(false);
    }
  };

  const doShare = async () => {
    setNotice(null);
    try {
      const result = await shareWallpaper(
        isLocal && localUri ? localUri : api.imageUrl(filename),
        filename
      );
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.message || 'Could not share that image.' });
      }
    } catch (err) {
      setNotice({ kind: 'error', text: err.message || 'Could not share that image.' });
    }
  };

  const doWallpaper = async () => {
    setWallpaperBusy(true);
    setNotice(null);
    try {
      const result = await setAsWallpaper(
        isLocal && localUri ? localUri : api.imageUrl(filename),
        wallpaperTarget
      );
      setNotice(
        result.ok
          ? { kind: 'ok', text: `Wallpaper updated (${TARGET_LABEL[wallpaperTarget] || 'home screen'}).` }
          : { kind: 'error', text: result.message || 'Could not set the wallpaper.' }
      );
    } catch (err) {
      setNotice({ kind: 'error', text: err.message || 'Could not set the wallpaper.' });
    } finally {
      setWallpaperBusy(false);
    }
  };

  // "Add text": the backend draws the caption onto a copy and the styled
  // file lands in the phone gallery (source 'phone', *_styled_text name so it
  // files under the Styled bucket). The original is never touched.
  const doApplyText = async ({ text, color, font, fontSize, orientation, x, y }) => {
    if (textBusy || !detail) {
      return;
    }
    setTextBusy(true);
    setNotice(null);
    try {
      const result = await applyTextOverlay({
        source: isLocal ? 'local' : 'server',
        filename,
        localUri,
        text,
        color,
        font,
        fontSize,
        orientation,
        placement: { x, y },
        existingNames: filenames,
        meta: localEntry ? localEntry.meta : null,
      });
      setTextSheetOpen(false);
      setNotice({ kind: result.ok ? 'ok' : 'error', text: result.message });
      // A styled copy of a phone-gallery image joins the store; rescan so it
      // appears with a real descriptor (uri included) in the swipe list.
      if (result.ok && result.filename && isLocal) {
        setReloadKey((key) => key + 1);
      }
    } finally {
      setTextBusy(false);
    }
  };

  // ---- Tags -----------------------------------------------------------------
  // Same tag store the Gallery uses, so a tag added here filters there too.
  const openTags = async () => {
    setTagDraft('');
    try {
      const map = await loadTagMap();
      setImageTags(tagsFor(map, filename));
    } catch (err) {
      setImageTags([]);
    }
    setTagSheetOpen(true);
  };

  const addTagDraft = () => {
    const tag = cleanTag(tagDraft);
    if (!tag) {
      return;
    }
    setImageTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
    setTagDraft('');
  };

  const saveTags = async () => {
    if (tagBusy) {
      return;
    }
    setTagBusy(true);
    try {
      await saveImageTags(filename, imageTags);
      setTagSheetOpen(false);
    } catch (err) {
      // tags are best-effort - closing anyway beats trapping the user
      setTagSheetOpen(false);
    } finally {
      setTagBusy(false);
    }
  };

  // "Generate again": hand the prompt this image was made from back to the
  // Generate screen, which fires it once (autoGenerate). The prompt lives in
  // the image's stored metadata; without it nothing is fired - the prompt field
  // is left as it was and the Generate screen says why.
  const generateAgain = () => {
    const savedPrompt = (detail?.prompt || '').trim();
    if (savedPrompt.length < 3) {
      // Detail lives on the root stack, above the tab navigator; Generate is
      // inside Tabs. Navigate to the parent route first, then the tab.
      navigation.navigate('Tabs', {
        screen: 'Generate',
        params: {
          handoffNotice:
            'This image has no saved prompt, so there is nothing to generate again from. The prompt field was left untouched - type a prompt to generate.',
          handoffNoticeNonce: Date.now(),
        },
      }, { pop: true });
      return;
    }
    const nonce = Date.now();
    navigation.navigate('Tabs', {
      screen: 'Generate',
      params: {
        builtPrompt: savedPrompt,
        builtPromptNonce: nonce,
        autoGenerate: true,
        autoGenerateNonce: nonce,
      },
    }, { pop: true });
  };

  // Deletes from whichever source is showing: the phone's own file, or the
  // server's copy.
  const doDelete = async () => {
    setDeleting(true);
    setActionError(null);
    try {
      if (isLocal) {
        const result = await deleteLocalImage(filename);
        if (!result.ok) {
          setActionError(result.message || 'Delete failed.');
          setConfirming(false);
          return;
        }
      } else {
        await api.deleteImage(filename);
      }
      navigation.goBack();
    } catch (err) {
      setActionError(err.message || 'Delete failed.');
      setConfirming(false);
    } finally {
      setDeleting(false);
    }
  };

  const copySeed = async () => {
    if (detail?.seed !== undefined && detail.seed !== null) {
      try {
        await Clipboard.setStringAsync(String(detail.seed));
        setCopiedSeed(true);
        setTimeout(() => setCopiedSeed(false), 2000);
      } catch (err) {
        console.error('Failed to copy seed:', err);
      }
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
    >
      {error !== null && (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            style={styles.secondaryButton}
            onPress={() => (isLocal ? setReloadKey((key) => key + 1) : load())}
          >
            <Text style={styles.secondaryButtonText}>{isLocal ? 'Rescan this phone' : 'Try again'}</Text>
          </Pressable>
        </View>
      )}

      {detail && (
        <>
          <View style={styles.imageWrap}>
            <View style={styles.imageStage} {...inlineResponder.panHandlers}>
              <WallpaperImage
                filename={filename}
                localUri={localUri}
                style={styles.image}
                resizeMode="contain"
              />
            </View>
            {canSwipe && (
              <>
                <Pressable
                  style={[styles.navArrow, styles.navArrowLeft, index === 0 && styles.navArrowDisabled]}
                  onPress={goPrev}
                  disabled={index === 0}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Previous wallpaper"
                >
                  <Text style={styles.navArrowText}>{'\u2039'}</Text>
                </Pressable>
                <Pressable
                  style={[styles.navArrow, styles.navArrowRight, index >= filenames.length - 1 && styles.navArrowDisabled]}
                  onPress={goNext}
                  disabled={index >= filenames.length - 1}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Next wallpaper"
                >
                  <Text style={styles.navArrowText}>{'\u203A'}</Text>
                </Pressable>
              </>
            )}
            {canSwipe && (
              <View style={styles.positionBadge}>
                <Text style={styles.positionText}>
                  {index + 1} / {filenames.length}
                </Text>
              </View>
            )}
            <Pressable
              style={styles.starButton}
              onPress={toggleFavorite}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={
                favorite ? 'Remove this wallpaper from favourites' : 'Star this wallpaper as a favourite'
              }
            >
              <Text style={[styles.starButtonText, favorite && styles.starButtonTextOn]}>
                {favorite ? '\u2605' : '\u2606'}
              </Text>
            </Pressable>
            {/* Web has no two-finger pinch to open the zoom viewer, so the
                button is the only way in on that platform. */}
            {Platform.OS === 'web' && (
              <Pressable
                style={styles.zoomButton}
                onPress={openViewer}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Open the zoom viewer"
              >
                <Text style={styles.zoomButtonText}>⤢</Text>
              </Pressable>
            )}
          </View>
          <Text style={styles.gestureHint}>
            {Platform.OS === 'web'
              ? 'Drag or tap the arrows to flip  |  Tap ⤢ to zoom'
              : 'Swipe or tap the arrows to flip  |  Pinch with two fingers to zoom'}
          </Text>

          {/* The result card's "engine fell back to free Pollinations" notice,
              same wording, carried over from Generate. Only for the image it
              belongs to - swiping to a neighbour hides it. */}
          {filename === generatedFilename && (
            <ProviderFallbackNotice
              providerId={generatedFallbackFrom}
              reason={generatedFallbackReason}
            />
          )}

          {/* Actions sit right under the image: the info card below can run
              to thousands of characters (prompt + Avoided), and nobody should
              scroll past it to set the wallpaper. Delete stays at the bottom. */}
          {notice !== null && (
            <View
              style={[styles.noticeCard, notice.kind === 'error' && styles.noticeCardError]}
            >
              <Text
                style={[styles.noticeText, notice.kind === 'error' && styles.noticeTextError]}
              >
                {notice.text}
              </Text>
            </View>
          )}

          {/* One filled primary button. Setting the wallpaper is what most
              people open an image to do; if this phone cannot set wallpapers,
              saving is the primary instead. */}
          {capabilities.canSetWallpaper ? (
            <>
              <View style={styles.targetBlock}>
                <Text style={styles.targetLabel}>Use it on</Text>
                <View style={styles.targetRow}>
                  {WALLPAPER_TARGETS.map((option) => {
                    const active = wallpaperTarget === option.id;
                    return (
                      <Pressable
                        key={option.id}
                        style={[styles.targetChip, active && styles.targetChipActive]}
                        onPress={() => setWallpaperTarget(option.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.targetChipText, active && styles.targetChipTextActive]}>
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <Pressable
                style={[
                  styles.primaryButton,
                  styles.primaryAfterTarget,
                  (saving || wallpaperBusy) && styles.buttonBusy,
                ]}
                onPress={doWallpaper}
                disabled={saving || wallpaperBusy}
                accessibilityRole="button"
              >
                {wallpaperBusy ? (
                  <ActivityIndicator color={colors.bg} />
                ) : (
                  <Text style={styles.primaryButtonText}>Set as wallpaper</Text>
                )}
              </Pressable>
            </>
          ) : (
            <Pressable
              style={[styles.primaryButton, (saving || wallpaperBusy) && styles.buttonBusy]}
              onPress={doSave}
              disabled={saving || wallpaperBusy}
              accessibilityRole="button"
            >
              {saving ? (
                <ActivityIndicator color={colors.bg} />
              ) : (
                <Text style={styles.primaryButtonText}>Save to device</Text>
              )}
            </Pressable>
          )}

          {/* Quieter actions: equal-width secondary buttons, two per row. */}
          <View style={styles.secondaryGrid}>
            {capabilities.canSetWallpaper && (
              <Pressable
                style={[styles.gridButton, (saving || wallpaperBusy) && styles.buttonBusy]}
                onPress={doSave}
                disabled={saving || wallpaperBusy}
                accessibilityRole="button"
              >
                {saving ? (
                  <ActivityIndicator color={colors.onControl} />
                ) : (
                  <Text style={styles.gridButtonText}>Save to device</Text>
                )}
              </Pressable>
            )}
            <Pressable style={styles.gridButton} onPress={doShare} accessibilityRole="button">
              <Text style={styles.gridButtonText}>Share</Text>
            </Pressable>
            <Pressable
              style={styles.gridButton}
              onPress={() => setTextSheetOpen(true)}
              disabled={textBusy}
              accessibilityRole="button"
            >
              <Text style={styles.gridButtonText}>Add text</Text>
            </Pressable>
            <Pressable style={styles.gridButton} onPress={openTags} accessibilityRole="button">
              <Text style={styles.gridButtonText}>Tags</Text>
            </Pressable>
            {/* Only offered for an image the owner just generated AND that has a
                stored prompt: without one there is nothing to re-run, so the
                button is hidden rather than offered and then refused. */}
            {canGenerateAgain && (
              <Pressable
                style={styles.gridButton}
                onPress={generateAgain}
                accessibilityRole="button"
              >
                <Text style={styles.gridButtonText}>Generate again</Text>
              </Pressable>
            )}
          </View>

          {/* Browsers cannot set the OS wallpaper - there is no API for it.
              Show the manual two-step instead of leaving a missing button. */}
          {Platform.OS === 'web' && (
            <View style={styles.noticeCard}>
              <Text style={styles.noticeText}>
                Browsers can't set the wallpaper directly. Save the image first, then set
                it as your wallpaper from your device's own settings - on Windows,
                right-click the saved file and choose "Set as desktop background"; on
                iPhone, Share {'\u2192'} Save Image, then open Photos {'\u2192'} Share
                {'\u2192'} "Use as Wallpaper".
              </Text>
            </View>
          )}

          <View style={styles.infoCard}>
            <View style={styles.fileBlock}>
              <Text style={styles.infoKey}>File</Text>
              <Text style={styles.fileValue} selectable>
                {detail.filename}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoKey}>Source</Text>
              <Text style={styles.infoValue}>
                {SOURCE_LABELS[detail.source] || detail.source}
              </Text>
            </View>
            {(() => {
              // Generated filenames carry the provider id as a prefix, so the
              // engine that actually painted the image is recoverable from the
              // name alone. Older imports (IMG_1234.jpg) and any filename
              // without a known prefix simply omit the row - we never print
              // "unknown" because the detail screen has no other source of
              // truth for an older image.
              const provider = providerFromFilename(detail.filename);
              const label = provider ? providerLabel(provider) : null;
              if (!provider || !label) {
                return null;
              }
              return (
                <View style={styles.infoRow}>
                  <Text style={styles.infoKey}>Made with</Text>
                  <Text style={styles.infoValue}>{label}</Text>
                </View>
              );
            })()}
            <View style={styles.infoRow}>
              <Text style={styles.infoKey}>Dimensions</Text>
              <Text style={styles.infoValue}>
                {detail.width && detail.height ? `${detail.width} x ${detail.height}` : '-'}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoKey}>Size</Text>
              <Text style={styles.infoValue}>{formatBytes(detail.size_bytes)}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={styles.infoKey}>Added</Text>
              <Text style={styles.infoValue}>
                {(detail.created_at || '').replace('T', ' ').slice(0, 16)} UTC
              </Text>
            </View>
            {detail.seed !== undefined && detail.seed !== null && (
              <View style={styles.seedRow}>
                <Text style={styles.infoKey}>Seed</Text>
                <Text style={styles.infoValue} selectable>
                  {detail.seed}
                </Text>
                <Pressable onPress={copySeed} style={styles.copyButton}>
                  <Text style={styles.copyButtonText}>
                    {copiedSeed ? 'Copied!' : 'Copy'}
                  </Text>
                </Pressable>
              </View>
            )}
            {detail.prompt ? (
              <View style={styles.promptBlock}>
                <Text style={styles.infoKey}>Prompt</Text>
                <Text style={styles.promptText} selectable>
                  {detail.prompt}
                </Text>
              </View>
            ) : null}
            {detail.negative_prompt ? (
              <View style={styles.promptBlock}>
                <Text style={styles.infoKey}>Avoided</Text>
                <Text style={[styles.promptText, styles.promptTextMuted]} selectable>
                  {detail.negative_prompt}
                </Text>
              </View>
            ) : null}
          </View>

          {confirming ? (
            <View style={styles.confirmCard}>
              <Text style={styles.confirmText}>
                {isLocal
                  ? `Remove ${detail.filename} from this phone?`
                  : `Delete ${detail.filename} permanently?`}
              </Text>
              <View style={styles.actionRow}>
                <Pressable
                  style={[styles.button, styles.cancelButton]}
                  onPress={() => setConfirming(false)}
                  disabled={deleting}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.button, styles.deleteButton]}
                  onPress={doDelete}
                  disabled={deleting}
                >
                  {deleting ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.deleteButtonText}>Yes, delete</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable style={styles.deleteButton} onPress={() => setConfirming(true)}>
              <Text style={styles.deleteButtonText}>Delete image</Text>
            </Pressable>
          )}
        </>
      )}

      <TextOverlaySheet
        visible={textSheetOpen}
        busy={textBusy}
        previewUri={isLocal ? localUri : api.imageUrl(filename)}
        onApply={doApplyText}
        onClose={() => setTextSheetOpen(false)}
      />

      {/* Tag editor - same store as the Gallery's tag sheet. */}
      <Modal
        visible={tagSheetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTagSheetOpen(false)}
      >
        <Pressable style={styles.tagBackdrop} onPress={() => setTagSheetOpen(false)}>
          {/* Stop taps inside the card from closing it. */}
          <Pressable style={styles.tagCard} onPress={() => {}}>
            <Text style={styles.tagTitle}>Tags</Text>
            <View style={styles.tagWrap}>
              {imageTags.length === 0 ? (
                <Text style={styles.tagEmpty}>No tags yet - type one below.</Text>
              ) : (
                imageTags.map((tag) => (
                  <Pressable
                    key={tag}
                    style={styles.tagPill}
                    onPress={() =>
                      setImageTags((prev) => prev.filter((t) => t !== tag))
                    }
                    accessibilityLabel={`Remove tag ${tag}`}
                  >
                    <Text style={styles.tagPillText}>{tag + ' \u00d7'}</Text>
                  </Pressable>
                ))
              )}
            </View>
            <View style={styles.tagInputRow}>
              <TextInput
                style={styles.tagInput}
                value={tagDraft}
                onChangeText={setTagDraft}
                placeholder="Add a tag, e.g. night"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={MAX_TAG_LENGTH}
                returnKeyType="done"
                onSubmitEditing={addTagDraft}
              />
              <Pressable style={styles.tagAddButton} onPress={addTagDraft}>
                <Text style={styles.tagAddText}>Add</Text>
              </Pressable>
            </View>
            {imageTags.length > 0 && (
              <Pressable
                style={styles.tagRemoveAll}
                onPress={() => setImageTags([])}
                accessibilityRole="button"
                accessibilityLabel="Remove all tags from this wallpaper"
              >
                <Text style={styles.tagRemoveAllText}>Remove all tags</Text>
              </Pressable>
            )}
            <Pressable
              style={styles.tagDone}
              onPress={saveTags}
              disabled={tagBusy}
              accessibilityRole="button"
            >
              <Text style={styles.tagDoneText}>{tagBusy ? 'Saving…' : 'Done'}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={viewerVisible}
        transparent
        animationType="none"
        onRequestClose={closeViewer}
      >
        <View style={styles.viewerBackdrop}>
          <View style={styles.viewerStage} {...viewerResponder.panHandlers}>
            <WallpaperImage
              filename={filename}
              localUri={localUri}
              style={[
                styles.viewerImage,
                {
                  transform: [
                    { translateX: transX },
                    { translateY: transY },
                    { scale: scaleAv },
                  ],
                },
              ]}
              resizeMode="contain"
            />
          </View>
          <Pressable style={styles.viewerClose} onPress={closeViewer} hitSlop={8}>
            <Text style={styles.viewerCloseText}>Close</Text>
          </Pressable>
          {canSwipe && (
            <>
              <Pressable
                style={[styles.navArrow, styles.navArrowLeft, index === 0 && styles.navArrowDisabled]}
                onPress={() => viewerGo(-1)}
                disabled={index === 0}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Previous wallpaper"
              >
                <Text style={styles.navArrowText}>{'\u2039'}</Text>
              </Pressable>
              <Pressable
                style={[styles.navArrow, styles.navArrowRight, index >= filenames.length - 1 && styles.navArrowDisabled]}
                onPress={() => viewerGo(1)}
                disabled={index >= filenames.length - 1}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Next wallpaper"
              >
                <Text style={styles.navArrowText}>{'\u203A'}</Text>
              </Pressable>
            </>
          )}
          {Platform.OS === 'web' && (
            <View style={styles.viewerZoomControls}>
              <Pressable
                style={styles.viewerZoomButton}
                onPress={() => zoomBy(1 / 1.5)}
                accessibilityRole="button"
                accessibilityLabel="Zoom out"
              >
                <Text style={styles.viewerZoomText}>−</Text>
              </Pressable>
              <Pressable
                style={styles.viewerZoomButton}
                onPress={() => zoomBy(1.5)}
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
              >
                <Text style={styles.viewerZoomText}>+</Text>
              </Pressable>
            </View>
          )}
          <Text style={styles.viewerHint}>
            {Platform.OS === 'web'
              ? 'Drag to move  |  +/− to zoom  |  Close exits'
              : 'Pinch to zoom  |  Drag to move  |  Double-tap toggles  |  Back closes'}
          </Text>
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
  centered: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageWrap: {
    position: 'relative',
  },
  imageStage: {
    width: '100%',
    height: IMAGE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardAlt,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  gestureHint: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  // Prev/next arrows flanking the image - the tap-friendly alternative to
  // swiping, which is easy to miss on web (and on small phone screens).
  navArrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -18,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navArrowLeft: {
    left: spacing.sm,
  },
  navArrowRight: {
    right: spacing.sm,
  },
  navArrowDisabled: {
    opacity: 0.3,
  },
  navArrowText: {
    color: colors.onImage,
    fontSize: 26,
    lineHeight: 30,
    marginTop: -2,
  },
  positionBadge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  positionText: {
    color: colors.onImage,
    fontSize: 12,
    fontWeight: '700',
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
  },
  viewerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImage: {
    width: '100%',
    height: '100%',
  },
  viewerClose: {
    position: 'absolute',
    top: 48,
    right: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderColor: 'rgba(255,255,255,0.4)',
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  viewerCloseText: {
    color: colors.onImage,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  viewerHint: {
    position: 'absolute',
    bottom: 40,
    left: 0,
    right: 0,
    color: colors.onImageMuted,
    fontSize: 12,
    textAlign: 'center',
  },
  infoCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
  },
  seedRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
  },
  infoKey: {
    color: colors.muted,
    fontSize: 14,
  },
  infoValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    maxWidth: '50%',
  },
  // The file name can be long, so it gets its own full-width, wrapping line
  // (and is selectable, so it can be copied).
  fileBlock: {
    paddingVertical: 7,
  },
  fileValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 4,
    lineHeight: 20,
  },
  copyButton: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  copyButtonText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  promptBlock: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  promptText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    marginTop: spacing.xs,
  },
  promptTextMuted: {
    color: colors.muted,
  },
  noticeCard: {
    backgroundColor: colors.noticeBg,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  noticeCardError: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
  },
  noticeText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  noticeTextError: {
    color: colors.danger,
    fontWeight: '500',
  },
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  primaryButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  // Follows the "Use it on" picker, so it sits closer to the chips it acts on.
  primaryAfterTarget: {
    marginTop: spacing.sm,
  },
  buttonBusy: {
    opacity: 0.7,
  },
  // Secondary actions under the primary button: same control fill + border
  // pair as the app's other secondary buttons, two per row.
  secondaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  gridButton: {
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
  gridButtonText: {
    color: colors.onControl,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  // Tag editor card (mirrors the Gallery's tag sheet look).
  tagBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  tagCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing.lg,
  },
  tagTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    marginBottom: spacing.sm,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  tagEmpty: {
    color: colors.muted,
    fontSize: 13,
  },
  tagPill: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  tagPillText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '600',
  },
  tagInputRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
  },
  tagInput: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: 9,
  },
  tagAddButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  tagAddText: {
    color: colors.onAccent,
    fontSize: 14,
    fontWeight: '700',
  },
  tagRemoveAll: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  tagRemoveAllText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '700',
  },
  tagDone: {
    marginTop: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  tagDoneText: {
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '800',
  },
  deleteButton: {
    backgroundColor: colors.dangerStrong,
    borderRadius: radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  deleteButtonText: {
    // White in every palette (onImage), because this fill is always a dark red -
    // the Daylight theme's dangerText is dark for light panels.
    color: colors.onImage,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  confirmCard: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
  confirmText: {
    color: colors.text,
    fontSize: 14,
    marginBottom: spacing.md,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  button: {
    flex: 1,
    borderRadius: radii.sm,
    paddingVertical: 11,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
  },
  cancelButtonText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  secondaryButton: {
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  secondaryButtonText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorCard: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
  },
  // ★ overlay on the image stage (top-left, mirrored to the position badge).
  starButton: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  starButtonText: {
    color: colors.onImage,
    fontSize: 20,
    lineHeight: 24,
  },
  starButtonTextOn: {
    color: colors.warn,
  },
  // Web-only zoom entry point, bottom-right of the image wrap (the top
  // corners belong to the star and the position badge).
  zoomButton: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  zoomButtonText: {
    color: colors.onImage,
    fontSize: 18,
    lineHeight: 22,
  },
  viewerZoomControls: {
    position: 'absolute',
    bottom: 40,
    right: 20,
    flexDirection: 'row',
    gap: spacing.sm,
  },
  viewerZoomButton: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderColor: 'rgba(255,255,255,0.4)',
    borderWidth: 1,
    borderRadius: radii.pill,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerZoomText: {
    color: colors.onImage,
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 26,
  },
  // Home / Lock / Both chooser above the Set-as-wallpaper button.
  targetBlock: {
    marginTop: spacing.md,
  },
  targetLabel: {
    color: colors.muted,
    fontSize: 13,
    marginBottom: spacing.xs,
  },
  targetRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  targetChip: {
    flex: 1,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  targetChipActive: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
  },
  targetChipText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  targetChipTextActive: {
    color: colors.accent,
  },
}));
