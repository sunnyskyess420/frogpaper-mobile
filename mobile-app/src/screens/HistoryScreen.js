// Prompt history - every prompt your wallpapers were made from, newest first.
// "Edit" (the filled button) loads the prompt into Generate so nothing runs
// until the user presses Generate; "Make again" is the quieter button that
// fires it straight away.
//
// Built from the phone's own gallery first (each saved image carries the prompt
// it was made from), so it works offline and survives the server's storage being
// wiped. Recent prompts from the backend are merged in as a bonus.
import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import api, { isOfflineError } from '../services/api';
import { listLocalImages } from '../services/localGallery';
import { colors, FIXED, radii, spacing, themedStyles, useTheme } from '../theme';

function dedupeBy(list, keyOf) {
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const key = keyOf(entry);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

export default function HistoryScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  // Prompt whose "Make again" tap has started a generation - guards a second
  // tap and shows "Starting..." on that row until Generate opens.
  const [startingPrompt, setStartingPrompt] = useState(null);
  const listRef = useRef(null);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setLoading(true);
    }
    setError(null);

    // 1) The phone's own gallery: reliable, offline, and the app's source of
    //    truth. Every saved image carries the prompt it was made from.
    let local = [];
    try {
      const files = await listLocalImages();
      local = files
        .filter((file) => typeof file.prompt === 'string' && file.prompt.trim().length >= 3)
        .sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
        .map((file) => ({
          prompt: file.prompt.trim(),
          negative_prompt:
            typeof file.negativePrompt === 'string' ? file.negativePrompt : null,
          at: file.mtime || 0,
        }));
      local = dedupeBy(local, (entry) => entry.prompt.toLowerCase());
    } catch (err) {
      // an unreadable store just means no local prompts
    }

    // 2) Recent prompts from the backend (adds anything made before the phone
    //    kept its own copy). Best-effort - a failure here must not blank a list
    //    we already have from the phone.
    let server = [];
    let serverError = null;
    try {
      const response = await api.recentPrompts(40);
      server = (response.prompts || [])
        .map((entry) => ({
          prompt: String(entry.prompt || '').trim(),
          negative_prompt: entry.negative_prompt || null,
        }))
        .filter((entry) => entry.prompt.length >= 3);
    } catch (err) {
      serverError = err;
    }

    const seen = new Set(local.map((entry) => entry.prompt.toLowerCase()));
    const merged = [...local];
    for (const entry of server) {
      const key = entry.prompt.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(entry);
      }
    }

    // Only surface an error when we have nothing to show AND the backend was the
    // problem - never hide a good local list behind a server hiccup.
    if (merged.length === 0 && serverError && isOfflineError(serverError)) {
      setError(
        Platform.OS === 'web'
          ? 'No internet connection. Prompts saved in this browser still show here, but none have been saved yet.'
          : 'No internet connection. Prompts saved on this phone still show here, but none have been saved yet.'
      );
    }

    setItems(merged);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(true);
    }, [load])
  );

  const makeAgain = (item) => {
    if (startingPrompt !== null) {
      return;
    }
    setStartingPrompt(item.prompt);
    const nonce = Date.now();
    // History is on the root stack; Generate lives inside the tab navigator.
    // The entry's own Avoid list travels with it - regenerating without it is
    // how the same prompt quietly comes back different.
    navigation.navigate('Tabs', {
      screen: 'Generate',
      params: {
        builtPrompt: item.prompt,
        builtPromptNonce: nonce,
        builtNegative: item.negative_prompt || '',
        builtNegativeNonce: nonce,
        autoGenerate: true,
        autoGenerateNonce: nonce,
      },
    }, { pop: true });
  };

  const editPrompt = (item) => {
    const nonce = Date.now();
    navigation.navigate('Tabs', {
      screen: 'Generate',
      params: {
        builtPrompt: item.prompt,
        builtPromptNonce: nonce,
        builtNegative: item.negative_prompt || '',
        builtNegativeNonce: nonce,
      },
    }, { pop: true });
  };

  const filtered = query.trim()
    ? items.filter((entry) =>
        `${entry.prompt}\n${entry.negative_prompt || ''}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      )
    : items;

  const renderItem = ({ item }) => (
    <View style={styles.card}>
      <Text style={styles.promptText}>{item.prompt}</Text>
      {item.negative_prompt ? (
        <Text style={styles.avoidText} numberOfLines={2}>
          Avoid: {item.negative_prompt}
        </Text>
      ) : null}
      <View style={styles.actionRow}>
        <Pressable
          style={styles.primaryButton}
          onPress={() => editPrompt(item)}
          accessibilityRole="button"
          accessibilityLabel="Edit prompt"
        >
          <Text style={styles.primaryButtonText}>Edit</Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => makeAgain(item)}
          disabled={startingPrompt !== null}
          accessibilityRole="button"
          accessibilityLabel="Make again now"
        >
          <Text style={styles.secondaryButtonText}>
            {startingPrompt === item.prompt ? 'Starting\u2026' : 'Make again'}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText}>Loading your prompts...</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList
        ref={listRef}
        data={filtered}
        keyExtractor={(item, index) => `${index}-${item.prompt}`}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        onScroll={(event) =>
          setShowScrollTop(event.nativeEvent.contentOffset.y > 600)
        }
        scrollEventThrottle={200}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + spacing.xl }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(false);
            }}
            tintColor={colors.accent}
          />
        }
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Search prompts..."
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            <Text style={styles.header}>
              {query.trim()
                ? `${filtered.length} of ${items.length} prompt${items.length === 1 ? '' : 's'}`
                : `${items.length} prompt${items.length === 1 ? '' : 's'}`}
            </Text>
            {/* Pull-to-refresh does not exist on web - this is the refresh. */}
            {Platform.OS === 'web' && (
              <Pressable
                style={styles.webRefresh}
                onPress={() => {
                  setRefreshing(true);
                  load(false);
                }}
                disabled={refreshing}
                accessibilityRole="button"
                accessibilityLabel="Refresh prompt history"
              >
                <Text style={styles.webRefreshText}>
                  {refreshing ? 'Refreshing…' : '↻ Refresh'}
                </Text>
              </Pressable>
            )}
            {error !== null && (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable style={styles.secondaryButton} onPress={() => load(true)}>
                  <Text style={styles.secondaryButtonText}>Retry</Text>
                </Pressable>
              </View>
            )}
            {error === null && items.length > 0 && (
              <Text style={styles.hint}>
                Tap "Edit" to load a prompt into Generate, or "Make again" to start it
                straight away.
              </Text>
            )}
          </View>
        }
        ListEmptyComponent={
          error === null ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>
                {query.trim() ? 'No matches' : 'No prompts yet'}
              </Text>
              <Text style={styles.emptyText}>
                {query.trim()
                  ? 'Nothing in your prompt history contains that text.'
                  : 'Generate a wallpaper and its prompt shows up here, ready to reuse. Wallpapers you saved before this feature existed may not appear.'}
              </Text>
              {!query.trim() && (
                <Pressable
                  style={styles.emptyButton}
                  onPress={() =>
                    navigation.navigate('Tabs', { screen: 'Generate' }, { pop: true })
                  }
                  accessibilityRole="button"
                >
                  <Text style={styles.emptyButtonText}>Go to Generate</Text>
                </Pressable>
              )}
            </View>
          ) : null
        }
      />
      {showScrollTop ? (
        <Pressable
          style={[styles.scrollTopButton, { bottom: insets.bottom + spacing.lg }]}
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
    padding: spacing.lg,
  },
  headerBlock: {
    marginBottom: spacing.md,
  },
  searchInput: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    fontSize: 14,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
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
  header: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: spacing.sm,
  },
  webRefresh: {
    alignSelf: 'flex-start',
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  webRefreshText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  hint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  promptText: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  avoidText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.xs,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: colors.bg,
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  secondaryButton: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: colors.onControl,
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
    gap: spacing.sm,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 19,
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
  emptyText: {
    color: colors.muted,
    fontSize: 14,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  // One filled button inside the empty state so the screen offers a way forward.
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
}));
