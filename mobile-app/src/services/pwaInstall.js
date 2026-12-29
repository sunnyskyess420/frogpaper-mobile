// Web only: keeps the browser's "install this app" prompt so the Settings
// screen can offer one plain Install button. Chrome and Edge fire
// `beforeinstallprompt` once the app looks installable; browsers that never
// fire it (Safari, Firefox) fall back to the browser's own menu route, which
// the Settings card explains in words.
//
// On the phone app this module is inert: nothing listens and every function
// answers "unavailable".
import { Platform } from 'react-native';

const isWeb = Platform.OS === 'web';

let deferredPrompt = null;
let installedNow = false;
const listeners = new Set();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      // one listener must never break the others
    }
  });
}

// Safe to call more than once: the listeners are attached only once.
export function initPwaInstall() {
  if (!isWeb || typeof window === 'undefined' || window.__frogpaperPwaHooked) {
    return;
  }
  window.__frogpaperPwaHooked = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the browser's own mini-banner away; Settings offers the button.
    event.preventDefault();
    deferredPrompt = event;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedNow = true;
    notify();
  });
}

// True once the browser has offered a prompt that one tap can show.
export function canPromptInstall() {
  return isWeb && deferredPrompt !== null;
}

// True when FrogPaper is already running as an installed app.
export function isStandalone() {
  if (!isWeb || typeof window === 'undefined') {
    return false;
  }
  if (installedNow) {
    return true;
  }
  try {
    return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  } catch (err) {
    return false;
  }
}

// Shows the browser's own install dialog.
// Resolves 'accepted' | 'dismissed' | 'unavailable'.
export async function promptInstall() {
  if (!canPromptInstall()) {
    return 'unavailable';
  }
  const event = deferredPrompt;
  deferredPrompt = null;
  try {
    event.prompt();
    const choice = await event.userChoice;
    return (choice && choice.outcome) || 'dismissed';
  } catch (err) {
    return 'unavailable';
  } finally {
    notify();
  }
}

// Lets a screen re-render when the install offer appears or is used up.
export function subscribePwaInstall(fn) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
