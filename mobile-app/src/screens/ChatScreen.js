// Community chat - the FrogPaper "Pond" chat, embedded from the website.
//
// The chat itself is a web page (chat.html on the FrogPaper website) backed
// by Firebase Firestore, so the app shows the exact same conversation the
// site does - no native reimplementation to keep in sync. react-native-webview
// needs domStorageEnabled for the chat's localStorage (visitor name, admin
// flag, panel size), and javaScriptEnabled for Firebase.
import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { colors, themedStyles, useTheme } from '../theme';

const CHAT_URL = 'https://sunnyskyess420.github.io/frogpaper-website/chat.html';

export default function ChatScreen() {
  // Colours live in the themed styles below; this re-renders on a switch.
  // The Pond accepts ?theme=<id>, so the embedded chat matches the app.
  const { id: themeId } = useTheme();
  const chatUrl = `${CHAT_URL}?theme=${encodeURIComponent(themeId)}`;
  const [failed, setFailed] = useState(false);
  // The app draws edge-to-edge, so the system navigation bar (back / home /
  // recents, or the gesture pill) sits on top of the WebView. Without this
  // padding the chat's input row lands underneath those buttons and cannot
  // be typed into.
  const insets = useSafeAreaInsets();

  if (failed) {
    return (
      <View style={styles.fallback}>
        <Text style={styles.fallbackTitle}>🐸 The Pond is unreachable</Text>
        <Text style={styles.fallbackBody}>
          The chat needs an internet connection. You can also open it in your browser.
        </Text>
        <Pressable style={styles.fallbackButton} onPress={() => Linking.openURL(chatUrl).catch(() => {})}>
          <Text style={styles.fallbackButtonText}>Open in browser</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.webview, { paddingBottom: insets.bottom }]}>
    <WebView
      source={{ uri: chatUrl }}
      style={styles.webview}
      javaScriptEnabled
      domStorageEnabled
      startInLoadingState
      renderLoading={() => (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accent} size="large" />
        </View>
      )}
      onError={() => setFailed(true)}
      onHttpError={(event) => {
        if (event.nativeEvent.statusCode >= 500) setFailed(true);
      }}
    />
    </View>
  );
}

const styles = themedStyles(() => ({
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: colors.bg,
  },
  fallbackTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 12,
    textAlign: 'center',
  },
  fallbackBody: {
    fontSize: 15,
    color: colors.muted,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 22,
  },
  fallbackButton: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  fallbackButtonText: {
    color: colors.onControl,
    fontWeight: '700',
    fontSize: 15,
  },
}));
