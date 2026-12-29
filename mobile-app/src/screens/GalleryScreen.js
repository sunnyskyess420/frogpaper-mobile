// Gallery - grid of wallpapers from the phone's own store (default) or the
// server. Search, sort, a favourites filter, tags, upload, import-from-SD, and a
// long-press action sheet (set wallpaper / star / tag / save / share / delete).
//
// Delete is undoable for a few seconds, and the grid renders cached thumbnails
// so it stays light with a large collection.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import api from '../services/api';
import { isOfflineError } from '../services/api';
import { loadGallery } from '../services/galleryCache';
import { PHONE, getGallerySource, takeGallerySourceNotice } from '../services/gallerySource';
import {
  deleteLocalImage,
  listLocalImages,
  saveLocalImage,
} from '../services/localGallery';
import { favoriteImageSet, toggleImageFavorite } from '../services/imageFavorites';
import {
  MAX_TAG_LENGTH,
  forgetImages,
  forgetTag,
  imagesWithTag,
  loadTagMap,
  makeTagSheet,
  pruneTags,
  sheetAddTag,
  sheetRemoveTag,
  tagImageList,
  tagSummary,
  tagsFor,
} from '../services/imageTags';
import { capabilities, setAsWallpaper } from '../services/deviceMedia';
import { saveWallpaper } from '../services/saveTarget';
import { shareWallpaper } from '../services/share';
import { getThumbnailUri } from '../services/thumbnails';
import { loadGalleryPrefs, saveGalleryPrefs } from '../services/galleryPrefs';
import {
  BUCKETS,
  BUCKET_LABELS,
  RATIO_FILTERS,
  RATIO_IDS,
  bucketOf,
  matchesFilters,
  ratioOf,
} from '../services/galleryFilters';
import {
  ensureDimensions,
  getDimensions,
  subscribeDimensions,
} from '../services/galleryDimensions';
import { exportImages, pickExportFolder } from '../services/bulkExport';
import { exportGalleryBackup, pickGalleryBackup } from '../services/galleryBackup';
import {
  backupIsDue,
  daysSinceBackup,
  lastBackupAt,
  markBackupDone,
  restoreBackupImages,
} from '../services/backupFormat';
import { hasSeenTip, markTipSeen } from '../services/coachTips';
import { shuffleWallpaperOnce } from '../services/shuffle';
import WallpaperImage from '../components/WallpaperImage';
import { colors, FIXED, radii, spacing, themedStyles, useTheme } from '../theme';

const UNDO_MS = 5000;

function formatSavedAt(ms) {
  if (!ms) {
    return 'unknown';
  }
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

// Best-effort timestamp for sorting, from either source's fields.
function stampOf(item) {
  if (item && typeof item.mtime === 'number' && item.mtime > 0) {
    return item.mtime;
  }
  if (item && item.created_at) {
    const parsed = Date.parse(item.created_at);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'favorites', label: '\u2605 Favourites first' },
  { id: 'name', label: 'A-Z' },
];

export default function GalleryScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  // Two columns is right for a phone; a wide browser window would stretch
  // each tile to absurd sizes, so web packs more columns in instead.
  // Desktop layout has a 200px sidebar, so subtract that from available width.
  const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
  const effectiveWidth = isDesktop ? windowWidth - 200 : windowWidth;
  const columns =
    Platform.OS === 'web'
      ? Math.max(4, Math.min(12, Math.floor((effectiveWidth - 64) / 110)))
      : 2;
  const [images, setImages] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  // 'phone' (the app's own store) or 'server' (the backend list).
  const [source, setSource] = useState(PHONE);
  // { text, offline } or null.
  const [error, setError] = useState(null);
  // Non-null while the grid shows a cached copy instead of a live server list.
  const [staleList, setStaleList] = useState(null);
  const [migrationNotice, setMigrationNotice] = useState(null);
  // Search / sort / favourites filter (client-side).
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  // Source bucket (all/generated/manual/styled) and aspect-ratio filters -
  // the phone port of the desktop's Gallery/Styled/Manual + ratio views.
  const [bucket, setBucket] = useState('all');
  const [ratio, setRatio] = useState('all');
  // Bumped whenever the dimension cache lands a new probe result.
  const [dimsTick, setDimsTick] = useState(0);
  const [favSet, setFavSet] = useState(() => new Set());
  // Tags: filename -> [tag], loaded with the list and filtered client-side.
  const [tagMap, setTagMap] = useState({});
  const [tagFilter, setTagFilter] = useState('');
  // The tag sheet: { names, tags, added, removed, draft } or null.
  const [tagSheet, setTagSheet] = useState(null);
  // The manage-tags sheet: every tag with its count and a delete-everywhere.
  const [tagManageOpen, setTagManageOpen] = useState(false);
  // Cached grid thumbnails, keyed by filename.
  const [thumbs, setThumbs] = useState({});
  const thumbsCacheRef = useRef({});
  // The long-press action sheet.
  const [sheetItem, setSheetItem] = useState(null);
  // Feedback for set/save/share (the bottom bar).
  const [notice, setNotice] = useState(null);
  // Success notices are confirmations, not alarms - they fade on their own.
  // Errors stay until tapped so a real problem is not missed.
  useEffect(() => {
    if (!notice || notice.kind === 'error') {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  // Undoable delete: the tile is hidden, an Undo bar shows, the file is really
  // removed after UNDO_MS unless undone.
  const [undo, setUndo] = useState(null);
  const [hidden, setHidden] = useState(() => new Set());
  const deleteTimer = useRef(null);
  // Remembered preferences + copy style + first-run tip.
  const [captionMode, setCaptionMode] = useState('name');
  const [tipVisible, setTipVisible] = useState(false);
  const [shuffleBusy, setShuffleBusy] = useState(false);
  const prefsReady = useRef(false);
  // Scroll-to-top: the list ref plus whether the owner has scrolled far enough
  // for the floating button to be worth showing.
  const listRef = useRef(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  // Selection mode for bulk actions.
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  // The sort/bucket/ratio chips live in one sheet now; the "+" button opens a
  // small menu that holds Upload image.
  const [sortFilterOpen, setSortFilterOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  // Gallery backup: lastBackup stays undefined until the first read lands so
  // the reminder does not flash before we know the real age.
  const [lastBackup, setLastBackup] = useState(undefined);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  // useFocusEffect below must know whether the grid already has images without
  // re-subscribing on every render (which would make it reload in a loop).
  const imageCountRef = useRef(0);

  useEffect(() => {
    imageCountRef.current = images.length;
  }, [images.length]);

  useEffect(() => {
    lastBackupAt()
      .then(setLastBackup)
      .catch(() => setLastBackup(null));
  }, []);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setLoading(true);
    }
    setError(null);

    try {
      setFavSet(await favoriteImageSet());
    } catch (err) {
      // stars are optional
    }

    try {
      setTagMap(await loadTagMap());
    } catch (err) {
      // tags are optional
    }

    const current = await getGallerySource();
    setSource(current);

    if (current === PHONE) {
      setMigrationNotice(await takeGallerySourceNotice());
      const locals = await listLocalImages();
      setImages(locals);
      setTotal(locals.length);
      // The phone list is complete, so tags for files that are gone can go too.
      try {
        setTagMap(await pruneTags(locals.map((img) => img.filename)));
      } catch (err) {
        // tags are optional
      }
      setStaleList(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setMigrationNotice(null);
    try {
      const result = await loadGallery({ limit: 200 });
      setImages(result.images || []);
      setTotal(result.total || 0);
      if (result.offline) {
        setStaleList({ savedAt: result.savedAt, offline: !result.error?.status });
      } else if (result.serverEmpty) {
        setStaleList({ savedAt: result.savedAt, offline: false, serverEmpty: true });
      } else {
        setStaleList(null);
      }
    } catch (err) {
      setError({
        text: err.message || 'Could not load the gallery.',
        offline: isOfflineError(err),
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(imageCountRef.current === 0);
    }, [load])
  );

  // Clear the delete timer if the screen unmounts mid-undo.
  useEffect(() => () => {
    if (deleteTimer.current) {
      clearTimeout(deleteTimer.current);
    }
  }, []);

  // Remembered sort / filter / caption, and the one-time long-press tip.
  useEffect(() => {
    let alive = true;
    loadGalleryPrefs()
      .then((prefs) => {
        if (!alive) {
          return;
        }
        setSortBy(prefs.sortBy);
        setFavoritesOnly(!!prefs.favoritesOnly);
        setCaptionMode(prefs.captionMode);
        setBucket(prefs.bucket);
        setRatio(prefs.ratio);
        setTagFilter(typeof prefs.tag === 'string' ? prefs.tag : '');
        prefsReady.current = true;
      })
      .catch(() => {
        prefsReady.current = true;
      });
    hasSeenTip('gallery-longpress')
      .then((seen) => {
        if (alive && !seen) {
          setTipVisible(true);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!prefsReady.current) {
      return;
    }
    saveGalleryPrefs({ sortBy, favoritesOnly, captionMode, bucket, ratio, tag: tagFilter });
  }, [sortBy, favoritesOnly, captionMode, bucket, ratio, tagFilter]);

  useEffect(() => subscribeDimensions(() => setDimsTick((tick) => tick + 1)), []);

  // Build simple cached thumbnails for the phone gallery, one at a time so the
  // screen never stalls. Cached across launches in the cache directory.
  useEffect(() => {
    if (source !== PHONE) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      for (const img of images) {
        if (cancelled) {
          return;
        }
        if (thumbsCacheRef.current[img.filename]) {
          continue;
        }
        const uri = await getThumbnailUri(img);
        if (cancelled) {
          return;
        }
        if (uri) {
          thumbsCacheRef.current[img.filename] = uri;
          setThumbs((prev) => ({ ...prev, [img.filename]: uri }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [images, source]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setImportNotice(null);
    load(false);
  }, [load]);

  // ---- Gallery backup -------------------------------------------------------
  // One JSON file with every local image (base64) + metadata. The owner keeps
  // it wherever they keep files; the reminder below nags every few days because
  // the gallery itself is only as durable as the device/browser holds it.
  const backUpNow = async () => {
    if (backupBusy) {
      return;
    }
    setBackupBusy(true);
    setNotice(null);
    try {
      const result = await exportGalleryBackup();
      if (result.ok) {
        await markBackupDone();
        setLastBackup(Date.now());
      }
      setNotice({
        kind: result.ok ? 'ok' : 'error',
        text: result.message || (result.ok ? 'Backup saved.' : 'Backup failed.'),
      });
    } catch (err) {
      setNotice({ kind: 'error', text: (err && err.message) || 'Backup failed.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreBackup = async () => {
    if (restoreBusy) {
      return;
    }
    setRestoreBusy(true);
    setNotice(null);
    try {
      const picked = await pickGalleryBackup();
      if (!picked || picked.cancelled) {
        return;
      }
      if (!picked.ok) {
        setNotice({ kind: 'error', text: picked.error || 'Could not read that backup.' });
        return;
      }
      const result = await restoreBackupImages(picked.doc.images);
      setNotice({
        kind: result.failed === 0 ? 'ok' : 'error',
        text:
          `Restored ${result.restored} image${result.restored === 1 ? '' : 's'}` +
          (result.failed ? ` (${result.failed} could not be restored).` : '.'),
      });
      await load(false);
    } catch (err) {
      setNotice({ kind: 'error', text: (err && err.message) || 'Restore failed.' });
    } finally {
      setRestoreBusy(false);
    }
  };

  const sourceUri = useCallback(
    (item) => (source === PHONE ? item.uri : api.imageUrl(item.filename)),
    [source]
  );

  // Probe image dimensions in the background so the ratio filter has real
  // pixel sizes to work with; each landed result re-renders the counts.
  useEffect(() => {
    ensureDimensions(images, sourceUri);
  }, [images, sourceUri]);

  // ---- Delete (undoable) ---------------------------------------------------
  const commitDelete = useCallback(
    async (item) => {
      setUndo(null);
      deleteTimer.current = null;
      const restore = () =>
        setHidden((prev) => {
          const next = new Set(prev);
          next.delete(item.filename);
          return next;
        });
      try {
        if (source === PHONE) {
          const result = await deleteLocalImage(item.filename);
          if (!result.ok) {
            setNotice({ kind: 'error', text: result.message || 'Delete failed.' });
            restore();
            return;
          }
        } else {
          await api.deleteImage(item.filename);
        }
        setImages((prev) => prev.filter((img) => img.filename !== item.filename));
        setTotal((prev) => Math.max(0, prev - 1));
        try {
          const { map } = await forgetImages([item.filename]);
          setTagMap(map);
        } catch (err) {
          // tags are optional
        }
      } catch (err) {
        setNotice({ kind: 'error', text: err.message || 'Delete failed.' });
        restore();
      } finally {
        restore();
      }
    },
    [source]
  );

  const armDelete = useCallback(
    (item) => {
      if (deleteTimer.current) {
        clearTimeout(deleteTimer.current);
      }
      setNotice(null);
      setHidden((prev) => new Set(prev).add(item.filename));
      setUndo({ item });
      deleteTimer.current = setTimeout(() => commitDelete(item), UNDO_MS);
    },
    [commitDelete]
  );

  const undoDelete = useCallback(() => {
    if (deleteTimer.current) {
      clearTimeout(deleteTimer.current);
      deleteTimer.current = null;
    }
    setHidden((prev) => {
      const next = new Set(prev);
      if (undo?.item) {
        next.delete(undo.item.filename);
      }
      return next;
    });
    setUndo(null);
  }, [undo]);

  // ---- Action sheet --------------------------------------------------------
  const toggleFavorite = async (item) => {
    try {
      const { list } = await toggleImageFavorite(item.filename);
      setFavSet(new Set(list));
    } catch (err) {
      // best-effort
    }
  };

  // ---- Selection mode (bulk actions) --------------------------------------
  const toggleSelect = (item) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(item.filename)) {
        next.delete(item.filename);
      } else {
        next.add(item.filename);
      }
      return next;
    });

  const toggleSelectMode = () => {
    setSelectMode((prev) => !prev);
    setSelected(new Set());
    setSheetItem(null);
  };

  const selectedItems = useMemo(
    () => images.filter((img) => selected.has(img.filename)),
    [images, selected]
  );

  const bulkDelete = () => {
    const count = selectedItems.length;
    if (count === 0) {
      return;
    }
    Alert.alert(
      'Delete wallpapers?',
      `Remove ${count} wallpaper${count === 1 ? '' : 's'} from ${
        source === PHONE ? 'this phone' : 'the server'
      }?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const names = new Set(selected);
            for (const item of selectedItems) {
              try {
                if (source === PHONE) {
                  await deleteLocalImage(item.filename);
                } else {
                  await api.deleteImage(item.filename);
                }
              } catch (err) {
                // keep going - one failure must not strand the rest
              }
            }
            setImages((prev) => prev.filter((img) => !names.has(img.filename)));
            setTotal((prev) => Math.max(0, prev - count));
            try {
              const { map } = await forgetImages([...names]);
              setTagMap(map);
            } catch (err) {
              // tags are optional
            }
            setSelected(new Set());
            setSelectMode(false);
            setBusy(false);
          },
        },
      ]
    );
  };

  const bulkSave = async () => {
    const count = selectedItems.length;
    if (count === 0) {
      return;
    }
    setBusy(true);
    setNotice(null);
    let saved = 0;
    for (const item of selectedItems) {
      try {
        const result = await saveWallpaper(sourceUri(item), item.filename);
        if (result.ok) {
          saved += 1;
        }
      } catch (err) {
        // counted via the total below
      }
    }
    setNotice({
      kind: saved === count ? 'ok' : 'error',
      text: `Saved ${saved} of ${count} wallpaper${count === 1 ? '' : 's'}.`,
    });
    setSelected(new Set());
    setSelectMode(false);
    setBusy(false);
  };

  // ---- Bulk export (M-16) ---------------------------------------------------
  // Original bytes or a centred 9:16 crop, written to a folder the owner picks
  // (SAF on Android) or the photo library elsewhere. The folder is chosen
  // BEFORE anything is written, so backing out leaves no partial files.
  const runExport = async (mode) => {
    const count = selectedItems.length;
    if (count === 0) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let destination;
      if (Platform.OS === 'android') {
        const folder = await pickExportFolder();
        if (folder.cancelled) {
          setNotice({ kind: 'ok', text: 'Export cancelled - nothing was written.' });
          return;
        }
        destination = { kind: 'saf', uri: folder.uri, name: folder.name };
      } else {
        destination = { kind: 'gallery' };
      }
      const items = selectedItems.map((item) => ({
        filename: item.filename,
        uri: sourceUri(item),
      }));
      const result = await exportImages(items, { mode, destination });
      const parts = [];
      if (result.exported.length > 0) {
        parts.push(`Exported ${result.exported.length} of ${count}.`);
      }
      if (result.failed.length > 0) {
        parts.push(`${result.failed.length} failed (${result.failed[0].message})`);
      }
      setNotice({
        kind: result.failed.length > 0 ? 'error' : 'ok',
        text: parts.join(' ') || 'Nothing exported.',
      });
      if (result.exported.length === count) {
        setSelected(new Set());
        setSelectMode(false);
      }
    } catch (err) {
      setNotice({ kind: 'error', text: (err && err.message) || 'Export failed.' });
    } finally {
      setBusy(false);
    }
  };

  const bulkExport = () => {
    const count = selectedItems.length;
    if (count === 0) {
      return;
    }
    Alert.alert(
      'Export wallpapers',
      `Export ${count} wallpaper${count === 1 ? '' : 's'} - original size or a centred 9:16 crop?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Original', onPress: () => runExport('original') },
        { text: '9:16 crop', onPress: () => runExport('portrait') },
      ]
    );
  };

  // ---- Shuffle now --------------------------------------------------------
  const shuffleNow = async () => {
    if (shuffleBusy) {
      return;
    }
    setShuffleBusy(true);
    setNotice(null);
    try {
      // Shuffle honours the view: only the wallpapers actually on screen -
      // every active filter (tag pill, bucket, ratio, search, favourites) -
      // can be picked.
      const result = await shuffleWallpaperOnce({
        onlyFilenames: visible.map((img) => img.filename),
      });
      setNotice({ kind: result.ok ? 'ok' : 'error', text: result.message });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: (err && err.message) || 'Could not change the wallpaper.',
      });
    } finally {
      setShuffleBusy(false);
    }
  };

  const runSheetAction = async (action) => {
    const item = sheetItem;
    setSheetItem(null);
    if (!item) {
      return;
    }
    setNotice(null);
    try {
      if (action === 'tag') {
        openTagSheet([item.filename]);
        return;
      }
      if (action === 'text') {
        // The overlay sheet lives on Detail; deep-link straight into it.
        navigation.navigate(
          'Detail',
          source === PHONE
            ? { filename: item.filename, local: true, openOverlay: true }
            : { filename: item.filename, openOverlay: true }
        );
        return;
      }
      if (action === 'set') {
        const result = await setAsWallpaper(sourceUri(item));
        setNotice(
          result.ok
            ? { kind: 'ok', text: 'Wallpaper set on the home screen.' }
            : { kind: 'error', text: result.message || 'Could not set the wallpaper.' }
        );
      } else if (action === 'star') {
        await toggleFavorite(item);
      } else if (action === 'save') {
        const result = await saveWallpaper(sourceUri(item), item.filename);
        setNotice({ kind: result.ok ? 'ok' : 'error', text: result.message });
      } else if (action === 'share') {
        const result = await shareWallpaper(sourceUri(item), item.filename);
        if (!result.ok) {
          setNotice({ kind: 'error', text: result.message || 'Could not share that image.' });
        }
      } else if (action === 'delete') {
        armDelete(item);
      }
    } catch (err) {
      setNotice({ kind: 'error', text: err.message || 'That action failed.' });
    }
  };

  const pickAndUpload = async () => {
    let asset = null;
    if (Platform.OS === 'web') {
      // expo-image-picker has no web implementation - a file input gives the
      // same { uri, fileName, mimeType } shape the rest of this flow expects.
      asset = await new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = () => {
          const file = input.files && input.files[0];
          if (!file) {
            resolve(null);
            return;
          }
          resolve({
            uri: URL.createObjectURL(file),
            fileName: file.name || `upload-${Date.now()}.jpg`,
            mimeType: file.type || 'image/jpeg',
          });
        };
        input.addEventListener('cancel', () => resolve(null));
        input.click();
      });
      if (!asset) {
        return;
      }
    } else {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permission && permission.granted === false) {
        setError({ text: 'Photo library permission is required to upload.', offline: false });
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }
      asset = result.assets[0];
    }
    setUploading(true);
    setError(null);
    try {
      if (source === PHONE) {
        const saved = await saveLocalImage({
          localUri: asset.uri,
          filename: asset.fileName || `upload-${Date.now()}.jpg`,
          meta: { source: PHONE },
        });
        if (!saved || !saved.ok) {
          throw new Error((saved && saved.message) || "Couldn't add that image.");
        }
        await load(false);
        return;
      }

      const uploaded = await api.uploadImage({
        uri: asset.uri,
        fileName: asset.fileName || 'upload.jpg',
        mimeType: asset.mimeType,
      });
      const uploadedName = uploaded && uploaded.image && uploaded.image.filename;
      if (source === PHONE && uploadedName) {
        await saveLocalImage({
          remoteUrl: api.imageUrl(uploadedName),
          filename: uploadedName,
          meta: { source: PHONE },
        });
      }
      await load(false);
    } catch (err) {
      setError({ text: err.message || 'Upload failed.', offline: false });
    } finally {
      setUploading(false);
    }
  };

  // The list actually shown: hidden (delete-pending) tiles removed, then the
  // search box, the favourites filter and the sort order applied.
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = images.filter((img) => !hidden.has(img.filename));
    list = list.filter((img) => matchesFilters(img, { bucket, ratio }, getDimensions));
    if (favoritesOnly) {
      list = list.filter((img) => favSet.has(img.filename));
    }
    if (tagFilter) {
      const tagged = new Set(imagesWithTag(tagMap, tagFilter));
      list = list.filter((img) => tagged.has(img.filename));
    }
    if (needle) {
      list = list.filter((img) => {
        const haystack = `${img.filename || ''} ${img.prompt || ''} ${img.source || ''}`;
        return haystack.toLowerCase().includes(needle);
      });
    }
    const sorted = [...list];
    if (sortBy === 'oldest') {
      sorted.sort((a, b) => stampOf(a) - stampOf(b));
    } else if (sortBy === 'name') {
      sorted.sort((a, b) => String(a.filename).localeCompare(String(b.filename)));
    } else if (sortBy === 'favorites') {
      sorted.sort(
        (a, b) =>
          (favSet.has(b.filename) ? 1 : 0) - (favSet.has(a.filename) ? 1 : 0) ||
          stampOf(b) - stampOf(a)
      );
    } else {
      sorted.sort((a, b) => stampOf(b) - stampOf(a));
    }
    return sorted;
  }, [images, query, sortBy, favoritesOnly, favSet, hidden, tagFilter, tagMap, bucket, ratio, dimsTick]);

  const filtersActive =
    favoritesOnly ||
    query.trim().length > 0 ||
    !!tagFilter ||
    bucket !== 'all' ||
    ratio !== 'all';

  // One-line summary on the collapsed "Sort & filter" trigger.
  const sortFilterSummary = `${(SORT_OPTIONS.find((o) => o.id === sortBy) || {}).label || sortBy} · ${BUCKET_LABELS[bucket]} · ${ratio === 'all' ? 'Any ratio' : RATIO_FILTERS[ratio].label}`;

  // ---- Tags ---------------------------------------------------------------
  // The chips above the grid: every tag with how many pictures carry it.
  const tagChips = useMemo(() => tagSummary(tagMap), [tagMap]);

  // Chip counts over the visible (non-hidden) set. Ratio counts only include
  // images whose dimensions have been probed so far - they grow as the
  // background probing lands.
  const bucketCounts = useMemo(() => {
    const counts = { all: 0, generated: 0, manual: 0, styled: 0 };
    images.forEach((img) => {
      if (hidden.has(img.filename)) {
        return;
      }
      counts.all += 1;
      counts[bucketOf(img)] += 1;
    });
    return counts;
  }, [images, hidden]);

  const ratioCounts = useMemo(() => {
    const counts = { all: 0, '16:9': 0, '9:16': 0, '1:1': 0 };
    images.forEach((img) => {
      if (hidden.has(img.filename)) {
        return;
      }
      counts.all += 1;
      const dims = getDimensions(img.filename);
      const found = dims ? ratioOf(dims.width, dims.height) : null;
      if (found) {
        counts[found] += 1;
      }
    });
    return counts;
    // dimsTick re-runs this when probes land.
  }, [images, hidden, dimsTick]);

  // Open the tag sheet for one picture or the whole selection. With several
  // pictures only the tags they all share are listed, so "Done" never strips a
  // tag the owner could not see.
  const openTagSheet = useCallback(
    (names) => {
      const unique = [...new Set((names || []).filter(Boolean))];
      if (unique.length === 0) {
        return;
      }
      const first = tagsFor(tagMap, unique[0]);
      const shared =
        unique.length === 1
          ? first
          : first.filter((tag) => unique.every((name) => tagsFor(tagMap, name).includes(tag)));
      setTagSheet(makeTagSheet(unique, shared));
    },
    [tagMap]
  );

  const addSheetTag = useCallback((raw) => {
    setTagSheet((prev) => sheetAddTag(prev, raw));
  }, []);

  const dropSheetTag = useCallback((tag) => {
    setTagSheet((prev) => sheetRemoveTag(prev, tag));
  }, []);

  const saveTagSheet = useCallback(async () => {
    let sheet = tagSheet;
    if (!sheet) {
      return;
    }
    // A tag still sitting in the field counts: Done commits it too, so typing
    // a name and tapping Done can never silently save nothing.
    if (sheet.draft && sheet.draft.trim()) {
      sheet = sheetAddTag(sheet);
    }
    setTagSheet(null);
    try {
      for (const tag of sheet.added) {
        await tagImageList(sheet.names, tag, 'add');
      }
      for (const tag of sheet.removed) {
        await tagImageList(sheet.names, tag, 'remove');
      }
      setTagMap(await loadTagMap());
      if (tagFilter && sheet.removed.includes(tagFilter)) {
        setTagFilter('');
      }
      setNotice({
        kind: 'ok',
        text:
          sheet.names.length > 1
            ? `Tags saved on ${sheet.names.length} wallpapers.`
            : 'Tags saved.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: 'Could not save those tags.' });
    }
  }, [tagSheet, tagFilter]);

  // "Remove all": queue every current tag for removal in one tap. The save
  // path already understands `removed`, so Done commits the wipe.
  const clearSheetTags = useCallback(() => {
    setTagSheet((prev) => {
      if (!prev) {
        return prev;
      }
      let next = prev;
      for (const tag of [...prev.tags]) {
        next = sheetRemoveTag(next, tag);
      }
      return next;
    });
  }, []);

  // The tag manager's delete: untag every picture carrying the tag, with a
  // confirm first. If the deleted tag was the active filter, clear it so the
  // grid does not stay empty.
  const deleteTagEverywhere = useCallback(
    (tag) => {
      Alert.alert(
        `Delete tag "${tag}"?`,
        'This removes the tag from every wallpaper that has it. The pictures themselves are not touched.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete tag',
            style: 'destructive',
            onPress: async () => {
              try {
                const result = await forgetTag(tag);
                setTagMap(await loadTagMap());
                if (tagFilter === tag) {
                  setTagFilter('');
                }
                setNotice({
                  kind: 'ok',
                  text: result.changed
                    ? `Tag "${tag}" removed from ${result.count} wallpaper${result.count === 1 ? '' : 's'}.`
                    : `Tag "${tag}" is already gone.`,
                });
              } catch (err) {
                setNotice({ kind: 'error', text: 'Could not delete that tag.' });
              }
            },
          },
        ]
      );
    },
    [tagFilter]
  );

  const renderItem = ({ item }) => {
    const isFav = favSet.has(item.filename);
    const isChecked = selected.has(item.filename);
    const thumb = source === PHONE ? thumbs[item.filename] || null : null;
    const caption = captionMode === 'prompt' && item.prompt ? item.prompt : item.filename;
    // Visible tag count on the tile - tagging should be discoverable, not
    // something you only find by long-pressing.
    const itemTagCount = tagsFor(tagMap, item.filename).length;
    return (
      <Pressable
        style={[styles.cell, selectMode && isChecked && styles.cellSelected]}
        onPress={() => {
          if (selectMode) {
            toggleSelect(item);
            return;
          }
          navigation.navigate(
            'Detail',
            source === PHONE ? { filename: item.filename, local: true } : { filename: item.filename }
          );
        }}
        onLongPress={() => {
          if (!selectMode) {
            setSheetItem(item);
          }
        }}
        delayLongPress={280}
      >
        <View style={styles.thumbWrap}>
          <WallpaperImage
            filename={item.filename}
            localUri={source === PHONE ? item.uri : null}
            overrideUri={thumb}
            style={styles.thumb}
            resizeMode="cover"
            preferCache={source !== PHONE && staleList !== null}
          />
          {itemTagCount > 0 && (
            <View style={styles.tagBadge} pointerEvents="none">
              <Text style={styles.tagBadgeText}>🏷 {itemTagCount}</Text>
            </View>
          )}
        </View>
        {selectMode ? (
          <View style={[styles.checkBadge, isChecked && styles.checkBadgeOn]}>
            <Text style={styles.checkBadgeText}>{isChecked ? '\u2713' : ''}</Text>
          </View>
        ) : (
          <>
            {/* Visible on every tile: opens the same action sheet as a
                long-press, so the best actions are never hidden. */}
            <Pressable
              style={styles.moreBadge}
              onPress={() => setSheetItem(item)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`More options for ${caption}`}
            >
              <Text style={styles.moreBadgeText}>{'\u22EF'}</Text>
            </Pressable>
            <Pressable
              style={styles.starBadge}
              onPress={() => toggleFavorite(item)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={isFav ? 'Remove from favourites' : 'Star as a favourite'}
            >
              <Text style={[styles.starBadgeText, isFav && styles.starBadgeTextOn]}>
                {isFav ? '\u2605' : '\u2606'}
              </Text>
            </Pressable>
          </>
        )}
        <Text style={styles.cellCaption} numberOfLines={2}>
          {caption}
        </Text>
      </Pressable>
    );
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText}>Loading gallery...</Text>
      </View>
    );
  }

  const phoneMode = source === PHONE;
  const backupDays = daysSinceBackup(lastBackup);
  const showBackupReminder =
    lastBackup !== undefined && phoneMode && total > 0 && backupIsDue(lastBackup);
  const offlineNoList = !phoneMode && error !== null && error.offline && images.length === 0;

  return (
    <View style={styles.screen}>
      <FlatList
        key={columns}
        ref={listRef}
        data={visible}
        keyExtractor={(item) => item.filename}
        renderItem={renderItem}
        numColumns={columns}
        onScroll={(event) =>
          setShowScrollTop(event.nativeEvent.contentOffset.y > 600)
        }
        scrollEventThrottle={200}
        columnWrapperStyle={styles.row}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + (undo || selectMode ? 96 : spacing.lg) },
        ]}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        updateCellsBatchingPeriod={50}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            {migrationNotice !== null && (
              <View style={styles.noticeCard}>
                <Text style={styles.noticeText}>{migrationNotice}</Text>
              </View>
            )}
            {showBackupReminder && (
              <View style={styles.tipCard}>
                <Text style={styles.tipText}>
                  {lastBackup === null
                    ? Platform.OS === 'web'
                      ? 'Your gallery only lives in this browser - save a backup file somewhere safe.'
                      : 'Your gallery only lives on this device - save a backup file somewhere safe.'
                    : `Last backup was ${backupDays} day${backupDays === 1 ? '' : 's'} ago - worth saving a fresh copy.`}
                </Text>
                <Pressable
                  style={styles.tipButton}
                  onPress={backUpNow}
                  disabled={backupBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Back up the gallery to a file"
                >
                  <Text style={styles.tipButtonText}>
                    {backupBusy ? 'Backing up…' : 'Back up now'}
                  </Text>
                </Pressable>
              </View>
            )}
            {tipVisible && (
              <View style={styles.tipCard}>
                <Text style={styles.tipText}>
                  Tip: tap {'\u22EF'} on a picture for more options: set, star, tags,
                  share, delete. The 🏷 badge shows a picture's tags.
                </Text>
                <Pressable
                  style={styles.tipButton}
                  onPress={() => {
                    setTipVisible(false);
                    markTipSeen('gallery-longpress');
                  }}
                >
                  <Text style={styles.tipButtonText}>Got it</Text>
                </Pressable>
              </View>
            )}
            {offlineNoList && (
              <View style={styles.offlineCard}>
                <Text style={styles.offlineTitle}>No internet connection</Text>
                <Text style={styles.offlineText}>
                  Check your Wi-Fi or turn off airplane mode. Nothing is saved on this
                  phone yet, so there is no list to show offline.
                </Text>
                <Pressable style={styles.retryButton} onPress={() => load(true)}>
                  <Text style={styles.retryButtonText}>Retry</Text>
                </Pressable>
              </View>
            )}
            {staleList !== null && (
              <View style={styles.offlineCard}>
                <Text style={styles.offlineTitle}>
                  {staleList.serverEmpty
                    ? Platform.OS === 'web'
                      ? 'No wallpapers on the server - showing the ones saved in this browser'
                      : 'No wallpapers on the server - showing the ones saved on this phone'
                    : staleList.offline
                      ? Platform.OS === 'web'
                        ? 'Offline - showing wallpapers saved in this browser'
                        : 'Offline - showing wallpapers saved on this phone'
                      : Platform.OS === 'web'
                        ? 'Server problem - showing wallpapers saved in this browser'
                        : 'Server problem - showing wallpapers saved on this phone'}
                </Text>
                <Text style={styles.offlineText}>
                  {staleList.serverEmpty
                    ? 'The server list is empty right now. These copies open and can be set as wallpaper.'
                    : `List saved ${formatSavedAt(
                        staleList.savedAt
                      )}. New wallpapers need the backend, but saved copies open and can be set as wallpaper.`}
                </Text>
              </View>
            )}

            {images.length > 0 && (
              <>
                <TextInput
                  style={styles.searchInput}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search names and prompts"
                  placeholderTextColor={colors.muted}
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                />
                {/* Sort, bucket and ratio used to be three rows of chips;
                    they now live in one sheet behind this single trigger. */}
                <Pressable
                  style={styles.filterRow}
                  onPress={() => setSortFilterOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort and filter. Currently: ${sortFilterSummary}`}
                >
                  <Text style={styles.filterRowLabel}>Sort & filter</Text>
                  <Text style={styles.filterRowValue} numberOfLines={1}>
                    {sortFilterSummary}
                  </Text>
                  <Text style={styles.filterRowChevron}>▾</Text>
                </Pressable>
                <Pressable
                  style={[styles.favToggle, favoritesOnly && styles.favToggleActive]}
                  onPress={() => setFavoritesOnly((prev) => !prev)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: favoritesOnly }}
                >
                  <Text
                    style={[styles.favToggleText, favoritesOnly && styles.favToggleTextActive]}
                  >
                    {favoritesOnly ? '\u2605 Showing favourites only' : '\u2606 Show favourites only'}
                  </Text>
                </Pressable>
                {/* Tags get their own titled section: the chips filter the
                    grid, Manage edits them, and Select several lives here with
                    the other wallpaper-grouping actions. */}
                <Text style={styles.tagSectionTitle}>Tags</Text>
                <View style={styles.tagRow}>
                  {tagChips.slice(0, 8).map(({ tag, count }) => {
                    const active = tagFilter === tag;
                    return (
                      <Pressable
                        key={tag}
                        style={[styles.tagChip, active && styles.tagChipActive]}
                        onPress={() => setTagFilter(active ? '' : tag)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={`Tag ${tag}, ${count} wallpaper${count === 1 ? '' : 's'}`}
                      >
                        <Text style={[styles.tagChipText, active && styles.tagChipTextActive]}>
                          {tag} {count}
                        </Text>
                      </Pressable>
                    );
                  })}
                  {tagFilter ? (
                    <Pressable style={styles.tagClear} onPress={() => setTagFilter('')}>
                      <Text style={styles.tagClearText}>Clear</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={styles.tagClear}
                    onPress={() => setTagManageOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Manage tags"
                  >
                    <Text style={styles.tagClearText}>Manage tags</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.toolChip, selectMode && styles.toolChipActive]}
                    onPress={toggleSelectMode}
                    accessibilityRole="button"
                    accessibilityLabel={
                      selectMode
                        ? 'Leave selection mode'
                        : 'Select several wallpapers to tag, save, export or delete them'
                    }
                  >
                    <Text style={[styles.toolChipText, selectMode && styles.toolChipTextActive]}>
                      {selectMode ? 'Done' : 'Select several'}
                    </Text>
                  </Pressable>
                </View>
                <View style={styles.toolRow}>
                  <View style={styles.toolGroup}>
                    <Pressable
                      style={styles.toolChip}
                      onPress={() => setCaptionMode((mode) => (mode === 'name' ? 'prompt' : 'name'))}
                      accessibilityRole="button"
                      accessibilityLabel={
                        captionMode === 'name'
                          ? 'Thumbnails show filenames. Tap to show prompts instead.'
                          : 'Thumbnails show prompts. Tap to show filenames instead.'
                      }
                    >
                      <Text style={styles.toolChipText}>
                        {captionMode === 'name' ? 'Labels: names' : 'Labels: prompts'}
                      </Text>
                    </Pressable>
                    {/* Setting a wallpaper is impossible on web/iOS, so the
                        shuffle button only appears where it can work. */}
                    {capabilities.canSetWallpaper && (
                      <Pressable
                        style={styles.toolChip}
                        onPress={shuffleNow}
                        disabled={shuffleBusy}
                        accessibilityRole="button"
                        accessibilityLabel="Pick a random wallpaper from the pictures currently shown and set it"
                      >
                        <Text style={styles.toolChipText}>
                          {shuffleBusy ? 'Picking…' : '🎲 Random wallpaper'}
                        </Text>
                      </Pressable>
                    )}
                    {/* Pull-to-refresh is a touch gesture - on web this chip
                        is the only way to re-pull the gallery list. */}
                    {Platform.OS === 'web' && (
                      <Pressable
                        style={styles.toolChip}
                        onPress={onRefresh}
                        disabled={refreshing}
                        accessibilityRole="button"
                        accessibilityLabel="Refresh the gallery"
                      >
                        <Text style={styles.toolChipText}>
                          {refreshing ? 'Refreshing…' : '↻ Refresh'}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              </>
            )}

            {/* Count on the left, compact "+" menu on the right - Upload
                image lives inside it (one extra tap, always reachable even
                when the gallery is empty). */}
            <View style={styles.countRow}>
              {!offlineNoList && (
                <Text style={styles.header}>
                  {filtersActive
                    ? `${visible.length} of ${total} shown`
                    : `${total} wallpaper${total === 1 ? '' : 's'}`}{' '}
                  {phoneMode
                    ? Platform.OS === 'web'
                      ? 'in this browser'
                      : 'on this phone'
                    : staleList !== null
                      ? Platform.OS === 'web'
                        ? 'saved in this browser'
                        : 'saved on this phone'
                      : 'on the server'}
                </Text>
              )}
              <Pressable
                style={[styles.addButton, uploading && styles.uploadButtonBusy]}
                onPress={() => setAddMenuOpen(true)}
                disabled={uploading}
                accessibilityRole="button"
                accessibilityLabel={uploading ? 'Uploading image' : 'Add a wallpaper to the gallery'}
              >
                {uploading ? (
                  <ActivityIndicator color={colors.bg} size="small" />
                ) : (
                  <Text style={styles.addButtonText}>+</Text>
                )}
              </Pressable>
            </View>
          </View>
        }
        ListEmptyComponent={
          offlineNoList ? null : filtersActive && images.length > 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No matches</Text>
              <Text style={styles.emptyText}>
                {tagFilter
                  ? `No wallpaper is tagged "${tagFilter}". Clear the tag filter to see everything.`
                  : favoritesOnly
                    ? 'Nothing here is starred yet. Tap the \u2606 on a wallpaper to star it.'
                    : 'No wallpaper matches that search. Try a word from the picture or its prompt.'}
              </Text>
            </View>
          ) : phoneMode ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No wallpapers yet</Text>
              <Text style={styles.emptyText}>
                Generate your first one, or import one from your SD card. Wallpapers you
                make or save show up here automatically.
              </Text>
              <Pressable
                style={styles.emptyButton}
                onPress={() => navigation.navigate('Generate')}
                accessibilityRole="button"
              >
                <Text style={styles.emptyButtonText}>Generate a wallpaper</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No wallpapers yet</Text>
              <Text style={styles.emptyText}>
                Generate your first one, or upload an image from this device.
              </Text>
              <Pressable
                style={styles.emptyButton}
                onPress={() => navigation.navigate('Generate')}
                accessibilityRole="button"
              >
                <Text style={styles.emptyButtonText}>Generate a wallpaper</Text>
              </Pressable>
            </View>
          )
        }
      />

      {/* Action sheet (long-press a tile). */}
      <Modal
        visible={sheetItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSheetItem(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheetItem(null)}>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {sheetItem ? sheetItem.filename : ''}
            </Text>
            {capabilities.canSetWallpaper && (
              <Pressable style={styles.sheetRow} onPress={() => runSheetAction('set')}>
                <Text style={styles.sheetRowText}>Set as wallpaper</Text>
              </Pressable>
            )}
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('star')}>
              <Text style={styles.sheetRowText}>
                {sheetItem && favSet.has(sheetItem.filename)
                  ? '\u2605 Remove from favourites'
                  : '\u2606 Add to favourites'}
              </Text>
            </Pressable>
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('tag')}>
              <Text style={styles.sheetRowText}>🏷 Tags</Text>
            </Pressable>
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('text')}>
              <Text style={styles.sheetRowText}>Add text</Text>
            </Pressable>
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('save')}>
              <Text style={styles.sheetRowText}>Save to device</Text>
            </Pressable>
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('share')}>
              <Text style={styles.sheetRowText}>Share</Text>
            </Pressable>
            <Pressable style={styles.sheetRow} onPress={() => runSheetAction('delete')}>
              <Text style={[styles.sheetRowText, styles.sheetRowTextDanger]}>Delete</Text>
            </Pressable>
            <Pressable style={styles.sheetCancel} onPress={() => setSheetItem(null)}>
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Sort & filter sheet: the three chip groups that used to sit inline
          in the header, grouped under labels. */}
      <Modal
        visible={sortFilterOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSortFilterOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSortFilterOpen(false)}>
          <View style={[styles.filterSheet, { paddingBottom: insets.bottom + spacing.md }]}>
            <Text style={styles.sheetTitle}>Sort & filter</Text>
            <ScrollView style={styles.filterScroll} keyboardShouldPersistTaps="handled">
              <Text style={styles.filterGroupLabel}>Sort</Text>
              <View style={styles.sortRow}>
                {SORT_OPTIONS.map((option) => {
                  const active = sortBy === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[styles.sortChip, active && styles.sortChipActive]}
                      onPress={() => setSortBy(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.filterGroupLabel}>Show</Text>
              <View style={styles.sortRow}>
                {BUCKETS.map((id) => {
                  const active = bucket === id;
                  return (
                    <Pressable
                      key={id}
                      style={[styles.sortChip, active && styles.sortChipActive]}
                      onPress={() => setBucket(id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                        {BUCKET_LABELS[id]} {bucketCounts[id]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.filterGroupLabel}>Ratio</Text>
              <View style={styles.sortRow}>
                {[{ id: 'all', label: 'Any ratio' }, ...RATIO_IDS.map((id) => ({ id, label: RATIO_FILTERS[id].label }))].map(
                  (option) => {
                    const active = ratio === option.id;
                    return (
                      <Pressable
                        key={option.id}
                        style={[styles.sortChip, active && styles.sortChipActive]}
                        onPress={() => setRatio(option.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                          {option.id === 'all'
                            ? option.label
                            : `${option.label} ${ratioCounts[option.id]}`}
                        </Text>
                      </Pressable>
                    );
                  }
                )}
              </View>
            </ScrollView>
            <Pressable style={styles.sheetCancel} onPress={() => setSortFilterOpen(false)}>
              <Text style={styles.sheetCancelText}>Done</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* "+" menu: compact home for gallery-level actions (Upload image). */}
      <Modal
        visible={addMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAddMenuOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setAddMenuOpen(false)}>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setAddMenuOpen(false);
                pickAndUpload();
              }}
            >
              <Text style={styles.sheetRowText}>
                {uploading ? 'Uploading…' : 'Upload image'}
              </Text>
            </Pressable>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setAddMenuOpen(false);
                backUpNow();
              }}
              disabled={backupBusy}
            >
              <Text style={styles.sheetRowText}>
                {backupBusy ? 'Backing up…' : 'Back up gallery to a file'}
              </Text>
            </Pressable>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                setAddMenuOpen(false);
                restoreBackup();
              }}
              disabled={restoreBusy}
            >
              <Text style={styles.sheetRowText}>
                {restoreBusy ? 'Restoring…' : 'Restore from backup file'}
              </Text>
            </Pressable>
            <Pressable style={styles.sheetCancel} onPress={() => setAddMenuOpen(false)}>
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Tag sheet: edit the tags of one picture or the current selection. */}
      <Modal
        visible={tagSheet !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setTagSheet(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable style={styles.sheetBackdrop} onPress={() => setTagSheet(null)}>
            {/* Stop taps inside the sheet from closing it. */}
            <Pressable
              style={[styles.tagSheet, { paddingBottom: insets.bottom + spacing.md }]}
              onPress={() => {}}
            >
            <Text style={styles.tagSheetTitle}>
              {tagSheet && tagSheet.names.length > 1
                ? `Tags for ${tagSheet.names.length} wallpapers`
                : 'Tags for this wallpaper'}
            </Text>
            <View style={styles.tagWrap}>
              {tagSheet && tagSheet.tags.length === 0 ? (
                <Text style={styles.tagEmpty}>No tags yet. Type one below.</Text>
              ) : null}
              {tagSheet
                ? tagSheet.tags.map((tag) => (
                    <Pressable
                      key={tag}
                      style={styles.tagPill}
                      onPress={() => dropSheetTag(tag)}
                      accessibilityLabel={`Remove tag ${tag}`}
                    >
                      <Text style={styles.tagPillText}>{tag + ' \u00d7'}</Text>
                    </Pressable>
                  ))
                : null}
            </View>
            <View style={styles.tagInputRow}>
              <TextInput
                style={styles.tagInput}
                value={tagSheet ? tagSheet.draft : ''}
                onChangeText={(text) =>
                  setTagSheet((prev) => (prev ? { ...prev, draft: text } : prev))
                }
                placeholder="Add a tag, e.g. night"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={MAX_TAG_LENGTH}
                returnKeyType="done"
                onSubmitEditing={() => addSheetTag()}
              />
              <Pressable style={styles.tagAddButton} onPress={() => addSheetTag()}>
                <Text style={styles.tagAddText}>Add</Text>
              </Pressable>
            </View>
            {tagSheet && tagChips.some(({ tag }) => !tagSheet.tags.includes(tag)) ? (
              <View style={styles.tagWrap}>
                {tagChips
                  .filter(({ tag }) => !tagSheet.tags.includes(tag))
                  .slice(0, 6)
                  .map(({ tag, count }) => (
                    <Pressable key={tag} style={styles.tagChip} onPress={() => addSheetTag(tag)}>
                      <Text style={styles.tagChipText}>
                        {tag} {count}
                      </Text>
                    </Pressable>
                  ))}
              </View>
            ) : null}
            {tagSheet && tagSheet.tags.length > 0 ? (
              <Pressable
                style={styles.tagClearAll}
                onPress={clearSheetTags}
                accessibilityRole="button"
                accessibilityLabel="Remove all tags from the selected wallpapers"
              >
                <Text style={styles.tagClearAllText}>Remove all tags</Text>
              </Pressable>
            ) : null}
            <View style={styles.tagSheetActions}>
              <Pressable style={styles.tagSaveButton} onPress={saveTagSheet}>
                <Text style={styles.tagSaveText}>Done</Text>
              </Pressable>
              <Pressable style={styles.tagCancel} onPress={() => setTagSheet(null)}>
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </Pressable>
            </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* Manage tags: every tag with its count; delete removes it everywhere. */}
      <Modal
        visible={tagManageOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTagManageOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setTagManageOpen(false)}>
          <Pressable
            style={[styles.tagSheet, { paddingBottom: insets.bottom + spacing.md }]}
            onPress={() => {}}
          >
            <Text style={styles.tagSheetTitle}>Tags</Text>
            <Text style={styles.tagEmpty}>
              Every tag on this phone, most used first. The × removes the tag
              from every wallpaper that has it - the pictures are not touched.
            </Text>
            <ScrollView style={styles.tagManageList}>
              {tagChips.length === 0 ? (
                <Text style={styles.tagEmpty}>No tags yet.</Text>
              ) : (
                tagChips.map(({ tag, count }) => (
                  <View key={tag} style={styles.tagManageRow}>
                    <Text style={styles.tagManageName} numberOfLines={1}>
                      {tag}
                    </Text>
                    <Text style={styles.tagManageCount}>{count}</Text>
                    <Pressable
                      style={styles.tagManageDelete}
                      onPress={() => deleteTagEverywhere(tag)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete tag ${tag} everywhere`}
                    >
                      <Text style={styles.tagManageDeleteText}>×</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </ScrollView>
            <Pressable style={styles.tagCancel} onPress={() => setTagManageOpen(false)}>
              <Text style={styles.sheetCancelText}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Bottom bar: undo takes priority, then action feedback, then load error. */}
      {selectMode ? (
        <View style={[styles.bottomBar, styles.selectBar, { bottom: insets.bottom }]}>
          <Text style={styles.selectCount}>{selected.size} selected</Text>
          <View style={styles.selectActions}>
            <Pressable
              style={styles.selectAction}
              onPress={bulkSave}
              disabled={busy || selected.size === 0}
            >
              <Text style={styles.selectActionText}>Save</Text>
            </Pressable>
            <Pressable
              style={styles.selectAction}
              onPress={() => openTagSheet([...selected])}
              disabled={busy || selected.size === 0}
            >
              <Text style={styles.selectActionText}>🏷 Tag</Text>
            </Pressable>
            <Pressable
              style={styles.selectAction}
              onPress={bulkExport}
              disabled={busy || selected.size === 0}
            >
              <Text style={styles.selectActionText}>Export</Text>
            </Pressable>
            <Pressable
              style={styles.selectAction}
              onPress={bulkDelete}
              disabled={busy || selected.size === 0}
            >
              <Text style={[styles.selectActionText, styles.selectActionDanger]}>Delete</Text>
            </Pressable>
          </View>
        </View>
      ) : undo ? (
        <View style={[styles.bottomBar, styles.undoBar, { bottom: insets.bottom + spacing.md }]}>
          <Text style={styles.undoText} numberOfLines={1}>
            Deleted {undo.item.filename}
          </Text>
          <Pressable style={styles.undoAction} onPress={undoDelete}>
            <Text style={styles.undoActionText}>Undo</Text>
          </Pressable>
        </View>
      ) : notice !== null ? (
        <Pressable
          style={[
            styles.bottomBar,
            notice.kind === 'error' ? styles.errorCard : styles.noticeBar,
            { bottom: insets.bottom + spacing.md },
          ]}
          onPress={() => setNotice(null)}
        >
          <Text style={notice.kind === 'error' ? styles.errorText : styles.noticeBarText}>
            {notice.text}
          </Text>
        </Pressable>
      ) : error !== null && !offlineNoList ? (
        <View
          style={[styles.bottomBar, styles.errorCard, { bottom: insets.bottom + spacing.md }]}
        >
          <Text style={styles.errorText}>{error.text}</Text>
        </View>
      ) : null}

      {/* Back to top: appears once the grid is scrolled well past the first
          screens, parked above the bottom bars so it never covers them. */}
      {showScrollTop ? (
        <Pressable
          style={[styles.scrollTopButton, { bottom: insets.bottom + 84 }]}
          onPress={() =>
            listRef.current &&
            listRef.current.scrollToOffset({ offset: 0, animated: true })
          }
          accessibilityRole="button"
          accessibilityLabel="Back to top"
        >
          <Text style={styles.scrollTopText}>↑</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  centered: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    color: colors.muted,
    fontSize: 14,
  },
  listContent: {
    padding: spacing.md,
  },
  headerBlock: {
    marginBottom: spacing.md,
  },
  offlineCard: {
    backgroundColor: colors.card,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  offlineTitle: {
    color: colors.warn,
    fontSize: 14,
    fontWeight: '700',
  },
  offlineText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.xs,
  },
  noticeCard: {
    backgroundColor: colors.card,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  noticeText: {
    color: colors.accent,
    fontSize: 13,
    lineHeight: 19,
  },
  retryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  retryButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  searchInput: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
  sortRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  sortChip: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  sortChipActive: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
  },
  sortChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  sortChipTextActive: {
    color: colors.accent,
  },
  favToggle: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  favToggleActive: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
  },
  favToggleText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
  },
  favToggleTextActive: {
    color: colors.accent,
  },
  header: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  // Collapsed "Sort & filter" trigger: label left, live summary, chevron.
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  filterRowLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },
  filterRowValue: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
  },
  filterRowChevron: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
  },
  filterGroupLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  // Taller than the action sheet: three labelled chip groups.
  filterSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    padding: spacing.lg,
    maxHeight: '75%',
  },
  filterScroll: {
    flexShrink: 1,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  // Compact "+" button - the menu behind it holds Upload image.
  addButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    // Keeps the button on the right even when the count line is hidden
    // (offline with nothing saved yet).
    marginLeft: 'auto',
  },
  uploadButtonBusy: {
    opacity: 0.7,
  },
  addButtonText: {
    color: colors.bg,
    fontSize: 22,
    fontWeight: '800',
    lineHeight: 24,
    textAlign: 'center',
  },
  row: {
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  cell: {
    flex: 1,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  thumbWrap: {
    width: '100%',
  },
  thumb: {
    width: '100%',
    aspectRatio: 0.7,
    backgroundColor: colors.cardAlt,
  },
  starBadge: {
    position: 'absolute',
    top: spacing.xs,
    right: spacing.xs,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  starBadgeText: {
    color: colors.onImage,
    fontSize: 16,
    lineHeight: 20,
  },
  starBadgeTextOn: {
    color: colors.warn,
  },
  // Bottom-left tag count - shows at a glance which pictures are tagged.
  tagBadge: {
    position: 'absolute',
    bottom: spacing.xs,
    left: spacing.xs,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagBadgeText: {
    color: colors.onImage,
    fontSize: 11,
    fontWeight: '700',
  },
  // Visible "more" button (top-left of every tile) - same dark pill look as the
  // star badge on the opposite corner.
  moreBadge: {
    position: 'absolute',
    top: spacing.xs,
    left: spacing.xs,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 1,
  },
  moreBadgeText: {
    color: colors.onImage,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
  },
  cellCaption: {
    color: colors.muted,
    fontSize: 11,
    padding: spacing.sm,
  },
  emptyCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing.xl,
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  // One filled button inside an empty state so the screen always offers a way
  // forward.
  emptyButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 12,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.md,
    alignItems: 'center',
  },
  emptyButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyText: {
    color: colors.muted,
    fontSize: 14,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  // Action sheet
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sheetTitle: {
    color: colors.muted,
    fontSize: 13,
    marginBottom: spacing.sm,
  },
  sheetRow: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  sheetRowText: {
    color: colors.onControl,
    fontSize: 15,
    fontWeight: '700',
  },
  sheetRowTextDanger: {
    color: colors.dangerText,
  },
  sheetCancel: {
    paddingVertical: 13,
    alignItems: 'center',
  },
  sheetCancelText: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: '700',
  },
  // Tags
  tagSectionTitle: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: spacing.xs,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.sm,
    alignItems: 'center',
  },
  tagChip: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
  },
  tagChipActive: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
  },
  tagChipText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  tagChipTextActive: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '800',
  },
  tagClear: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    justifyContent: 'center',
  },
  tagClearText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  tagSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    maxHeight: '70%',
  },
  tagManageList: {
    flexGrow: 0,
  },
  tagManageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  tagManageName: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    marginRight: spacing.sm,
  },
  tagManageCount: {
    color: colors.muted,
    fontSize: 12,
    marginRight: spacing.sm,
  },
  tagManageDelete: {
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
  },
  tagManageDeleteText: {
    color: colors.danger,
    fontSize: 18,
    fontWeight: '700',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  tagSheetTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  tagEmpty: {
    color: colors.muted,
    fontSize: 12,
  },
  tagPill: {
    backgroundColor: colors.control,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
  },
  tagPillText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },
  tagInputRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  tagInput: {
    flex: 1,
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  tagAddButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
  },
  tagAddText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '800',
  },
  tagClearAll: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  tagClearAllText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: '700',
  },
  tagSheetActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  tagSaveButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  tagSaveText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
  },
  tagCancel: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  // Bottom bars
  bottomBar: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    borderRadius: radii.md,
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  undoBar: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
  },
  undoText: {
    color: colors.onControl,
    fontSize: 14,
    flex: 1,
  },
  undoAction: {
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
  },
  undoActionText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '800',
  },
  noticeBar: {
    backgroundColor: colors.noticeBg,
    borderColor: colors.accent,
    borderWidth: 1,
  },
  noticeBarText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  errorCard: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
    borderWidth: 1,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
  },
  // First-run tip
  // First-run tip and backup reminder: one slim row (sentence on the left,
  // small button on the right) so the wallpapers stay above the fold. They
  // used to be two orange-bordered cards stacked on top of the grid.
  tipCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  tipText: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  tipButton: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  tipButtonText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '700',
  },
  // Tool row (caption / shuffle / select)
  toolRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  toolGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  toolChip: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  toolChipActive: {
    borderColor: colors.accent,
  },
  toolChipText: {
    color: colors.onControl,
    fontSize: 12,
    fontWeight: '700',
  },
  toolChipTextActive: {
    color: colors.accent,
  },
  cellSelected: {
    borderColor: colors.accent,
  },
  checkBadge: {
    position: 'absolute',
    top: spacing.xs,
    right: spacing.xs,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.onImage,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadgeOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  checkBadgeText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '900',
  },
  // Scroll-to-top floating button
  scrollTopButton: {
    position: 'absolute',
    right: spacing.lg,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: FIXED.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  scrollTopText: {
    color: colors.bg,
    fontSize: 22,
    fontWeight: '900',
    marginTop: -2,
  },
  // Selection bar: docked to the screen's bottom edge (above the system nav
  // bar via the inline `bottom` inset) instead of floating as a card, with
  // flat text actions - the old floating box with boxed buttons inside it
  // read as two overlapping panels.
  selectBar: {
    left: 0,
    right: 0,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderTopWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderRadius: 0,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingHorizontal: spacing.lg,
  },
  selectCount: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  selectActions: {
    flexDirection: 'row',
    gap: spacing.lg,
  },
  selectAction: {
    paddingHorizontal: spacing.xs,
    paddingVertical: 8,
  },
  selectActionText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
  },
  selectActionDanger: {
    color: colors.dangerText,
  },
}));
