#!/usr/bin/env node
/**
 * check-ios.js - the iOS readiness guards (start of the iOS transition).
 *
 *     node scripts/check-ios.js
 *     npm run check:ios
 *
 * FrogPaper is an Expo / React Native app, so most of it already runs on iOS.
 * What iOS cannot do is set the wallpaper (no public API), and what iOS does
 * not use is the APK self-updater and the SD-card folder. These checks prove
 * the config and the capability gating that keep iOS builds clean stay in
 * place. They are source/config checks - an actual iOS build needs macOS or
 * EAS Build and is not done here.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PASS = '\x1b[32m[PASS]\x1b[0m';
const FAIL = '\x1b[31m[FAIL]\x1b[0m';

let passes = 0;
let failures = 0;

function check(name, condition, detail) {
  if (condition) {
    passes += 1;
    console.log(`${PASS} ${name}`);
  } else {
    failures += 1;
    console.log(`${FAIL} ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function main() {
  console.log('ios readiness');
  const appJson = JSON.parse(read('app.json'));
  const expo = appJson.expo || {};
  const ios = expo.ios || {};
  const eas = JSON.parse(read('eas.json'));

  // ---- app identity --------------------------------------------------------
  check('app.json has an iOS bundle identifier', ios.bundleIdentifier === 'com.frogpaper.mobile', String(ios.bundleIdentifier));
  check('app.json has an iOS build number', typeof ios.buildNumber === 'string' && ios.buildNumber.length > 0, String(ios.buildNumber));
  check('app.json declares no non-exempt encryption (skips export compliance)', ios.infoPlist && ios.infoPlist.ITSAppUsesNonExemptEncryption === false);
  check('app.json keeps iPad support', ios.supportsTablet === true);
  check('app.json keeps the backend transport exception', !!(ios.infoPlist && ios.infoPlist.NSAppTransportSecurity));

  // ---- permissions ---------------------------------------------------------
  const plugins = expo.plugins || [];
  const mediaPlugin = plugins.find((p) => (Array.isArray(p) ? p[0] : p) === 'expo-media-library');
  const mediaConfig = Array.isArray(mediaPlugin) ? mediaPlugin[1] : {};
  check(
    'expo-media-library explains the iOS Photos (add-only) permission',
    typeof mediaConfig.savePhotosPermission === 'string' && /photo library/i.test(mediaConfig.savePhotosPermission)
  );

  // ---- EAS iOS profiles ----------------------------------------------------
  check('eas.json has an iOS preview profile', !!(eas.build && eas.build['ios-preview'] && eas.build['ios-preview'].ios));
  check('eas.json has an iOS production profile', !!(eas.build && eas.build['ios-production'] && eas.build['ios-production'].ios));
  check(
    'Android EAS profiles are untouched',
    eas.build.preview.android.buildType === 'apk' && eas.build.production.android.buildType === 'app-bundle'
  );

  // ---- capability split ----------------------------------------------------
  const iosMedia = read('src/services/deviceMedia.js');
  const androidMedia = read('src/services/deviceMedia.android.js');
  check('iOS default deviceMedia: canSetWallpaper is false', /canSetWallpaper:\s*false/.test(iosMedia));
  check('Android deviceMedia: canSetWallpaper is true', /canSetWallpaper:\s*true/.test(androidMedia));
  check(
    'iOS setAsWallpaper explains the manual Photos route',
    iosMedia.includes('Use as Wallpaper') && iosMedia.includes('reason:') && iosMedia.includes('unsupported')
  );
  check('APK self-update is Android-only', /apkInstallSupported\(\)\s*\{\s*return Platform\.OS === 'android';/.test(read('src/services/apkUpdate.js')));
  check('SD-card folder (SAF) is Android-only', /SAF_SUPPORTED\s*=\s*Platform\.OS === 'android'/.test(read('src/services/saveTarget.js')));
  check(
    'iOS photo permission is requested write-only (add to Photos)',
    /writeOnly\s*=\s*Platform\.OS === 'ios'/.test(read('src/services/nativeSave.js')) &&
      /getPermissionsAsync\(writeOnly\)/.test(read('src/services/nativeSave.js')) &&
      /requestPermissionsAsync\(writeOnly\)/.test(read('src/services/nativeSave.js'))
  );

  // ---- UI gating -----------------------------------------------------------
  const home = read('src/screens/HomeScreen.js');
  check('Home hides the New wallpaper now card without the wallpaper API', home.includes('capabilities.canSetWallpaper') && /\.\.\.\(capabilities\.canSetWallpaper/.test(home));
  check('Home skips automatic wallpaper rotation without the wallpaper API', /if \(!capabilities\.canSetWallpaper \|\| rotationRanRef\.current\)/.test(home));
  check(
    'Home shows the update prompt on Android only',
    /Platform\.OS === 'android' && shouldPromptUpdate/.test(home)
  );
  const settings = read('src/screens/SettingsScreen.js');
  check('Settings gates the rotation controls on canSetWallpaper', settings.includes('capabilities.canSetWallpaper ? (') && settings.includes("iOS does not let apps change the wallpaper directly"));
  check(
    'Settings hides the SD-card import button off Android',
    /gallerySource === PHONE && \([\s\S]*?Platform\.OS === 'android'/.test(settings)
  );
  check('Settings tells iOS users updates come from the App Store', settings.includes("Platform.OS === 'ios'") && settings.includes('through the App Store'));
  const generate = read('src/screens/GenerateScreen.js');
  check('Generate gates Set as wallpaper on capabilities', generate.includes('capabilities.canSetWallpaper'));
  const detail = read('src/screens/DetailScreen.js');
  check('Detail gates Set as wallpaper on capabilities', detail.includes('capabilities.canSetWallpaper'));
  const gallery = read('src/screens/GalleryScreen.js');
  check('Gallery sheet gates Set as wallpaper on capabilities', gallery.includes('capabilities.canSetWallpaper'));

  // ---- native modules ------------------------------------------------------
  const wallpaperPkg = path.join(ROOT, 'node_modules/react-native-wallpaper-manager');
  const hasIosNative =
    fs.existsSync(path.join(wallpaperPkg, 'ios')) ||
    fs.existsSync(path.join(wallpaperPkg, 'index.podspec')) ||
    (fs.existsSync(wallpaperPkg) &&
      fs.readdirSync(wallpaperPkg).some((name) => name.endsWith('.podspec')));
  check('react-native-wallpaper-manager carries no iOS native code (autolinking skips it)', !hasIosNative);
  check('WallpaperManagerFix config plugin is Android-only', read('src/plugins/WallpaperManagerFix.js').includes("withDangerousMod(config, [\n      'android',") || /withDangerousMod\(config, \[\s*'android',/.test(read('src/plugins/WallpaperManagerFix.js')));
  check('SigningConfig config plugin is Android-only', read('src/plugins/SigningConfig/index.js').includes('withAppBuildGradle'));
  check('ios/ is generated, never committed', read('.gitignore').split(/\r?\n/).some((line) => line.trim() === '/ios'));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
