// Community chat - web build.
//
// The native screen embeds the Pond with react-native-webview, which has no
// web implementation. On web the same page drops into a plain iframe instead -
// it is the same chat.html on the website, so the conversation is identical.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { unstable_createElement } from 'react-native-web';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, themedStyles, useTheme } from '../theme';

const CHAT_URL = 'https://sunnyskyess420.github.io/frogpaper-website/chat.html';

export default function ChatScreen() {
  // The Pond takes ?theme=<id> and repaints itself in the app's palette.
  // key={themeId} reloads the frame when the theme changes in Settings.
  const { id: themeId } = useTheme();
  const insets = useSafeAreaInsets();
  const chatUrl = `${CHAT_URL}?theme=${encodeURIComponent(themeId)}`;

  return (
    <View style={[styles.frame, { paddingBottom: insets.bottom }]}>
      {unstable_createElement('iframe', {
        key: themeId,
        src: chatUrl,
        style: {
          border: 'none',
          width: '100%',
          height: '100%',
          display: 'block',
          backgroundColor: colors.bg,
        },
        title: 'The Pond chat',
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  frame: {
    flex: 1,
    backgroundColor: colors.bg,
  },
}));
