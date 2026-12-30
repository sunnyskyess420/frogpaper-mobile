// Root stack + bottom tabs for the FrogPaper screens.
//
// All nine screens used to live in a single native stack, so going from
// Generate to Gallery to Settings meant repeated back taps and the Build
// screen was only reachable from a button inside Generate. The five daily
// destinations - Home, Generate, Gallery, Chat and Settings - now live in a
// bottom tab bar, so each is one tap from the others. The three less-visited
// screens - Build, Detail, History - push onto the root stack above the
// tabs, so Back returns to whichever tab the user came from.
//
// In React Navigation 7 a screen inside the tab navigator can call
// navigation.navigate('Detail') / navigate('Build') and the call bubbles
// up to the parent stack, so the existing navigation calls in the screens
// are unchanged.
//
// No icon library is installed in this app, so tab icons are plain Unicode
// glyphs - the same vocabulary the rest of the app already uses for the
// dice, the build puzzle piece and the star. Every tab has an
// accessibility label so screen readers do not have to read the glyph
// aloud.
import React, { useEffect, useState } from 'react';
import { Platform, Text, useWindowDimensions } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { colors, useTheme } from '../theme';
import { saveLastTab, webStartTab } from '../services/lastTab';
import GalleryScreen from '../screens/GalleryScreen';
import GenerateScreen from '../screens/GenerateScreen';
import DetailScreen from '../screens/DetailScreen';
import HomeScreen from '../screens/HomeScreen';
import PromptBuilderScreen from '../screens/PromptBuilderScreen';
import SettingsScreen from '../screens/SettingsScreen';
import HistoryScreen from '../screens/HistoryScreen';
import ChatScreen from '../screens/ChatScreen';
import FrogMascot from '../components/FrogMascot';

// Home and Generate show the frog large in their own content, so their
// headers leave the small mark off. Every other page gets it from the shared
// header options below.
const noHeaderMascot = () => null;

// Shared by the tab headers and the stack-push headers so a Build header
// looks exactly like a Home header. colours.card is the header background,
// colours.accent is the back arrow / tint, colours.bg is the body
// background. headerShadowVisible: false keeps the original flat look.
// Built per render rather than once at import, so the header/bodies follow the
// active theme like the rest of the app.
function headerOptions() {
  return {
    headerStyle: { backgroundColor: colors.card },
    // The back chevron takes the tint colour; accent can be a low-contrast
    // hue on some themes (Halloween orange on spellbook purple), so the
    // chrome uses the always-readable text colour instead. Titles keep the
    // accent via headerTitleStyle below.
    headerTintColor: colors.text,
    headerTitleStyle: { fontWeight: '700', color: colors.accent },
    contentStyle: { backgroundColor: colors.bg },
    headerShadowVisible: false,
    // A small frog at the right end of every header, so each page carries the
    // mascot without changing its layout. Decorative; the back button and
    // title stay where they were.
    headerRight: () => <FrogMascot variant="header" />,
  };
}

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

// Plain Unicode glyphs (no icon library). Rendered through Text so the
// tab bar's tint colour shows through - we deliberately avoid any
// fontFamily override so the glyphs fall back to the platform emoji font
// when the system font lacks them.
function TabGlyph({ children, focused }) {
  return (
    <Text
      style={{
        fontSize: 20,
        color: focused ? colors.accent : colors.muted,
        lineHeight: 22,
        textAlign: 'center',
      }}
    >
      {children}
    </Text>
  );
}

function TabsNavigator() {
  useTheme();
  const { width } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && width >= 768;
  // The phone app opens on Home. The web app opens on the tab the visitor
  // used last, and on Generate for a fresh visit: people who open the web
  // app came to make a wallpaper, and Home is a sparse welcome page. The
  // saved name is read before the navigator mounts, so initialRouteName is
  // still honoured (it is only read on the first render).
  const [startTab, setStartTab] = useState(Platform.OS === 'web' ? null : 'Home');
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return undefined;
    }
    let cancelled = false;
    webStartTab()
      .then((tab) => {
        if (!cancelled) {
          setStartTab(tab);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStartTab('Generate');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!startTab) {
    return null;
  }
  return (
    <Tabs.Navigator
      initialRouteName={startTab}
      screenListeners={({ route }) => ({
        focus: () => {
          if (Platform.OS === 'web') {
            saveLastTab(route.name);
          }
        },
      })}
      screenOptions={({ route }) => ({
        ...headerOptions(),
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        // Desktop: a left sidebar instead of the bottom bar. React Navigation
        // lays the sidebar and the screens out side by side (row) itself, so
        // the bar must not be force-positioned - only the colours are ours.
        tabBarPosition: isDesktop ? 'left' : 'bottom',
        // The sidebar's built-in active pill fills with the tint colour; the
        // tab glyphs are drawn in that same accent, so keep the pill off and
        // let the accent icon + label mark the active tab (as on the phone).
        tabBarActiveBackgroundColor: 'transparent',
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          borderTopWidth: isDesktop ? 0 : 1,
          // A slim rail on desktop (the library default is a 360px drawer).
          ...(isDesktop ? { width: 220, minWidth: 0 } : {}),
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
        headerTitle: route.name === 'Home' ? 'FrogPaper' : undefined,
      })}
    >
      <Tabs.Screen
        name="Home"
        component={HomeScreen}
        options={{
          title: 'FrogPaper',
          headerRight: noHeaderMascot,
          tabBarIcon: ({ focused }) => <TabGlyph focused={focused}>{'\u2302'}</TabGlyph>,
          tabBarAccessibilityLabel: 'Home',
        }}
      />
      <Tabs.Screen
        name="Generate"
        component={GenerateScreen}
        options={{
          title: 'Generate',
          headerRight: noHeaderMascot,
          tabBarIcon: ({ focused }) => <TabGlyph focused={focused}>{'\uD83C\uDFA8'}</TabGlyph>,
          tabBarAccessibilityLabel: 'Generate a wallpaper',
        }}
      />
      <Tabs.Screen
        name="Gallery"
        component={GalleryScreen}
        options={{
          title: 'Gallery',
          tabBarIcon: ({ focused }) => <TabGlyph focused={focused}>{'\uD83D\uDDBC\uFE0F'}</TabGlyph>,
          tabBarAccessibilityLabel: 'Browse the gallery',
        }}
      />
      <Tabs.Screen
        name="Chat"
        component={ChatScreen}
        options={{
          title: 'Community chat',
          tabBarLabel: 'Chat',
          tabBarIcon: ({ focused }) => <TabGlyph focused={focused}>{'\uD83D\uDCAC'}</TabGlyph>,
          tabBarAccessibilityLabel: 'Community chat',
        }}
      />
      <Tabs.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          title: 'Settings',
          tabBarIcon: ({ focused }) => <TabGlyph focused={focused}>{'\u2699\uFE0F'}</TabGlyph>,
          tabBarAccessibilityLabel: 'Settings',
        }}
      />
    </Tabs.Navigator>
  );
}

// The native-stack web header draws its back chevron from a native asset
// that does not exist on the web platform - the button renders as an empty,
// invisible 30px box. A tiny stylesheet puts a themed "‹" glyph back.
function WebBackGlyph() {
  useTheme();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return undefined;
    }
    let styleEl = document.getElementById('frogpaper-web-back');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'frogpaper-web-back';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = [
      'a[aria-label$=", back"]{display:flex;align-items:center;justify-content:center;color:' +
        colors.text +
        ' !important;}',
      'a[aria-label$=", back"]>div{display:none;}',
      'a[aria-label$=", back"]::before{content:"\\2039";font-size:30px;line-height:1;font-weight:700;}',
    ].join('\n');
    return undefined;
  }, [colors.text]);
  return null;
}

export default function AppNavigator() {
  useTheme();
  return (
    <>
      <WebBackGlyph />
      <Stack.Navigator
      initialRouteName="Tabs"
      screenOptions={headerOptions()}
    >
      {/* The tab bar itself has its own per-screen headers (see above), so
          the root stack's wrapper screen must not draw a second header on
          top. */}
      <Stack.Screen
        name="Tabs"
        component={TabsNavigator}
        options={{ headerShown: false }}
      />
      {/* The three less-visited screens push on top of the tabs. Back
          returns to whichever tab the user came from because the tab
          navigator is the previous stack entry. */}
      <Stack.Screen name="Build" component={PromptBuilderScreen} options={{ title: 'Build' }} />
      <Stack.Screen name="Detail" component={DetailScreen} options={{ title: 'Detail' }} />
      <Stack.Screen name="History" component={HistoryScreen} options={{ title: 'Prompt history' }} />
    </Stack.Navigator>
    </>
  );
}
