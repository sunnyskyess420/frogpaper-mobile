// The web app opens on Generate (the thing visitors come to do) and remembers
// which tab was open last, so a returning visitor lands where they left off.
// The phone app keeps Home as its start tab and never reads this.
//
// Unreadable storage, or a tab name that no longer exists, reads as "no
// saved tab" - the caller then falls back to Generate.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const LAST_TAB_KEY = '@frogpaper/lastTab';

export const TAB_NAMES = ['Home', 'Generate', 'Gallery', 'Chat', 'Settings'];

export function isTabName(name) {
  return TAB_NAMES.includes(name);
}

// The tab a fresh web visit opens on.
export const WEB_START_TAB = 'Generate';

export async function loadLastTab() {
  try {
    const raw = await AsyncStorage.getItem(LAST_TAB_KEY);
    return isTabName(raw) ? raw : null;
  } catch (err) {
    return null;
  }
}

export function saveLastTab(name) {
  if (!isTabName(name)) {
    return Promise.resolve();
  }
  return AsyncStorage.setItem(LAST_TAB_KEY, name).catch(() => {});
}

// Which tab a web visit should open on: the remembered one, else Generate.
export async function webStartTab() {
  const saved = await loadLastTab();
  return saved || WEB_START_TAB;
}
