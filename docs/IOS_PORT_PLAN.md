# FrogPaper iOS port — plan & status

Goal: ship FrogPaper Mobile on iOS (App Store / TestFlight) alongside Android.
The app is Expo SDK 57 / RN 0.86, so one codebase serves both — this is a port,
not a rewrite.

## Done (commit 5d99131, "iOS prep")

- `app.json`: iOS identity — `bundleIdentifier: com.frogpaper.mobile`,
  `buildNumber`, `supportsTablet`, ATS exception for the self-hosted backend,
  `ITSAppUsesNonExemptEncryption: false`.
- `eas.json`: `ios-preview` (internal distribution) and `ios-production`
  (store) build profiles.
- iOS gating: Home shuffle card, wallpaper rotation toggle, and the APK
  self-update prompt now hide/disable on iOS (`canSetWallpaper: false`).
- `nativeSave.js`: iOS uses write-only photo permission
  (`NSPhotoLibraryAddUsageDescription` via `savePhotosPermission`) — no full
  library access prompt.
- `deviceMedia.js` is the iOS entrypoint: save-to-Photos works;
  `setAsWallpaper` returns a manual fallback ("Photos > Share > Use as
  Wallpaper") because iOS exposes no wallpaper API.
- `check:ios` suite (27 checks) + all 29 suites green; iOS Hermes bundle
  exports cleanly (~2.8 MB).

## Remaining work

### Code (Devin can do all of this on Windows)

1. ~~**Gate `expo-intent-launcher` import in `apkUpdate.js`**~~ — verified
   unnecessary: expo-intent-launcher ships an empty `{}` stub for iOS, the
   import is safe, and `installApk` is unreachable (`apkInstallSupported()`
   gates every caller). `react-native-wallpaper-manager` is isolated to
   `deviceMedia.android.js` + the Android-only `WallpaperManagerFix` plugin.
2. ~~**iOS "Set as wallpaper" UX**~~ — already correct: `canSetWallpaper:
   false` makes Detail/Generate/Gallery show "Save to device" as primary and
   "Share" opens the iOS share sheet; `setAsWallpaper` returns the manual
   Photos-route message if ever hit. `shareWallpaper` (expo-sharing) works
   on iOS as-is.
3. ~~**Update path**~~ — already handled: Settings → About shows "Updates
   arrive through the App Store" on iOS; `runUpdateInstall` falls back to
   opening the release page, never calls the APK installer.
4. ~~**SD-card import**~~ — folder picker was already Android-gated; the
   "Import from my SD folder" button now hides off Android too (it could
   only fail there). Bulk export already falls back to Photos library on
   iOS.
5. ~~**Rotation / daily wallpaper**~~ — never runs on iOS: Home skips it via
   `canSetWallpaper`, Settings rotation controls are replaced by an
   explanation, and `setAsWallpaper` would refuse anyway.
6. **The Pond (community chat)** — biggest App Store review risk. Apple
   requires UGC apps to have: content filtering, report mechanism,
   block-user, and a way to contact you. Audit what exists; likely need to
   add report/block before submission or remove the tab for iOS.
7. **Privacy nutrition labels** — camera/photos usage, the chat feature,
   Sentry crash reporting (data collected → disclose), backend calls.
8. **Screenshots + metadata** for App Store Connect (6.7" + 6.5" iPhone,
   13" iPad if supportsTablet stays on).
9. **EAS project linking** — `eas init` already done (projectId in app.json).
   Run `eas build --platform ios --profile ios-preview` — works from Windows,
   builds in the cloud. Needs an Apple Developer account ($99/yr) for
   device/internal builds; simulator builds need none.

### Can't be done from Windows

- `expo prebuild` for iOS (generates the Xcode project) — needs macOS or
  Linux. EAS Build sidesteps this entirely (cloud macOS builders), so a Mac
  is only needed for local debugging.
- App Store Connect setup, screenshots on-device, TestFlight testing.

## Open questions for the owner

- New GitHub repo for iOS? Recommended: NO — keep one repo
  (`frogpaper-mobile`); iOS and Android share ~95% of the code and one
  release flow. A separate repo would fork the codebase and double every
  change. Revisit only if the iOS app diverges intentionally.
- Apple Developer Program membership ($99/yr) — required for TestFlight and
  App Store. Simulator-only testing is free.
- Keep `supportsTablet: true`? iPad support doubles screenshot requirements
  and review surface; turning it off simplifies launch.
- The Pond on iOS: invest in moderation features, or ship iOS without chat
  first?

## Credit-equivalent estimate

Autoclaw burned ~432 credits getting here. Rough remaining scope for Devin:
the code-gating items (1–5) are small — hours, not days. The real cost is
Apple-side: developer account, EAS builds (~30–60 min each in queue), App
Store metadata/screenshots, and review rounds (UGC/chat is the likely
rejection point). Budget several review iterations.
