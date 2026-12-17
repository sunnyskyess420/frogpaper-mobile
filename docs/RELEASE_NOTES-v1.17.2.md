# FrogPaper Mobile 1.17.2 - release notes

**App 1.17.2 (versionCode 61) · Android 7.0+**

A community release: FrogPaper users can now talk to each other without
leaving the app.

## New

- **Community chat ("The Pond").** A new card on the Home screen opens an
  in-app chat powered by the same Firebase backend as the website chat, so
  phone and desktop users share one conversation. Messages arrive in real
  time, you pick (or are given) a frog name, and you can edit or delete your
  own messages.
- New `Chat` screen pushed onto the navigation stack; the chat itself is the
  website's `chat.html` embedded in a WebView, so improvements ship with the
  site and never require an app update.

## Checks

- `npm run check:versions` - 8/8; `app.json`, `package.json` and
  `android/app/build.gradle` agree on **1.17.2 / versionCode 61**.
- `check:navigation` - 19/19; `check:screens` - 29/29.
- Release APK: built, signed with the release key (CN=FrogPaper, SHA-256
  `f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644`)
  and verified with `aapt` (versionCode 61 / versionName 1.17.2) and
  `apksigner verify`.

APK SHA-256: `5aceb055fa171ebd8b1f49450d1f23f4aa31f2c68fd2a37edd3d353f56e7a859`

## Install

1. Download `FrogPaper-release-signed.apk` below.
2. Android 7.0 or newer. Allow installs from your browser or file manager when
   Android asks ("Install unknown apps").
3. Install over an existing FrogPaper install - this build is signed with the
   same release key, so app data is kept.
