// Community chat - web build.
//
// The native screen embeds the Pond with react-native-webview, which has no
// web implementation. On web the same page drops into a plain iframe instead -
// it is the same chat.html on the website, so the conversation is identical.
import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { unstable_createElement } from 'react-native-web';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, themedStyles, useTheme } from '../theme';

const CHAT_URL = 'https://sunnyskyess420.github.io/frogpaper-website/chat.html';

// GitHub Pages lets browsers keep chat.html for several minutes, so after the
// website is updated an open or recently used app can keep showing the old
// page inside the frame. A fresh value in the address makes the browser fetch
// the current page. It is fixed once per app load (not per render), so the
// frame does not reload while you use it.
const LOAD_ID = Date.now().toString(36);

export default function ChatScreen() {
  // The Pond takes ?theme=<id> and repaints itself in the app's palette.
  // key={themeId} reloads the frame when the theme changes in Settings.
  const { id: themeId } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const chatUrl = `${CHAT_URL}?theme=${encodeURIComponent(themeId)}&v=${LOAD_ID}`;

  // The Pond's back arrow cannot navigate the app from inside the frame (a
  // link would just load inside it), so chat.html posts this message and the
  // app switches to Home. Both pages share one origin (github.io), and only
  // that origin is trusted.
  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      if (!event.data || event.data.type !== 'frogpaper:pond-back') {
        return;
      }
      navigation.navigate('Home');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [navigation]);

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
