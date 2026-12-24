# Handoff to Devin — FrogPaper Mobile 1.17.1 release

**Date:** 2026-12-17
**Why this handoff:** the user's AutoClaw session was stopped to conserve credits
(178 left). The code and docs are done and pushed; what remains is finishing the
signed APK release and updating the website.

---

## 1. TL;DR — current state

| Item | State |
|------|-------|
| Backend | **1.9.47 live on Render** (`https://frogpaper-mobile.onrender.com/api/health` returns `version: 1.9.47`) |
| Mobile repo (`main`) | Clean at commit `7fda4aa` (pushed to `origin/main`) |
| App version | **1.17.1 / versionCode 60** (app.json, package.json, package-lock, local `android/app/build.gradle`) |
| Docs | README, `docs/RELEASE_NOTES-v1.17.1.md`, `docs/PLAN_STATUS.md`, `docs/START_HERE_TOMORROW.md` updated and pushed |
| APK | **Gradle already produced a complete, correctly signed 1.17.1 APK** at `mobile-app/android/app/build/outputs/apk/release/app-release.apk`, but `release.ps1` was killed before its last two steps. See §3. |
| Root `FrogPaper-release-signed.apk` | **STILL THE OLD 1.17.0 BUILD (versionCode 59)** — do not upload it. |
| Website repo | Untouched at `e1b8369`, **still shows 1.17.0 / old SHA-256**. |

---

## 2. Repos and paths

- **Mobile repo:** `C:\FrogPaperMobile` (junction to `E:\C drive\FrogPaper\FrogPaperMobile`)
  - GitHub: `https://github.com/sunnyskyess420/frogpaper-mobile` (branch `main`)
  - Android project: `mobile-app\android` (gitignored, exists locally with release signing configured)
  - Release helper: `E:\C drive\FrogPaper\FrogPaperWebsite\tools\release.ps1`
- **Website repo:** `E:\C drive\FrogPaper\FrogPaperWebsite`
  - GitHub: `https://github.com/sunnyskyess420/frogpaper-website` (branch `main`, clean)
- Android SDK: `C:\Users\alive\AppData\Local\Android\Sdk` (build-tools 35.0.0 / 36.0.0)
- Keystore: `mobile-app/android/app/frogpaper-release.keystore` via `keystore.properties` (path stored as `C:/FrogPaperMobile/...`, works through the junction)

---

## 3. What is already done (do not redo)

**Commit `4593724`** — Center the wallpaper focal point so phone home-screen icons do not cover it
- `backend/services/image_generation.py`: added `FOCAL_PLACEMENT_SENTENCE` ("Main subject and focal point centered in the middle of the image, not at the bottom, with a calm uncluttered lower area so phone home-screen icons do not cover the subject."). Included in `POLLINATIONS_QUALITY_SUFFIX` (Pollinations, Hugging Face, Replicate) and appended to Gemini's prompt.
- `backend/tests/test_focal_placement.py`: new, 12 checks, all pass.
- Backend `APP_VERSION` bumped to `1.9.47`; pushed; Render deployed; verified live.

**Commit `7fda4aa`** — Release 1.17.1 (versionCode 60) / backend 1.9.47
- `mobile-app/app.json`: `version` 1.17.1, `android.versionCode` 60
- `mobile-app/package.json` + `package-lock.json`: 1.17.1
- `README.md`: versions line, "New in 1.17.1", test table row, "Verified for 1.17.1" section
- `docs/RELEASE_NOTES-v1.17.1.md`: new release notes; has placeholder
  `APK SHA-256: <!-- fill in from the signed build output -->`
- `docs/PLAN_STATUS.md`: current status refreshed to 1.17.1 / 1.9.47
- `docs/START_HERE_TOMORROW.md`: historical-snapshot banner added
- `mobile-app/android/app/build.gradle` (local only, gitignored): `versionCode 60`, `versionName "1.17.1"`

**Checks already run (results for the docs):**
- `python backend/tests/test_focal_placement.py` → 12 PASS / 0 FAIL
- `python backend/tests/test_subject_enhancer.py` → 98 PASS / 0 FAIL
- `python backend/tests/test_filenames.py` → 17 PASS / 0 FAIL
- `npm run check:versions` (in `mobile-app`) → 8/8 PASS
- All 28 `check:*` app suites: **27 pass**; `check:theme` has **2 pre-existing failures**
  (raw hex colours in `GalleryScreen.js`, `HistoryScreen.js`, `ColorPicker.js`,
  `Slider.js`, `TextOverlaySheet.js`; `themedStyles()` bypass in `ColorPicker.js`,
  `Slider.js`). Unrelated to 1.17.1 — do not fix as part of this release.
- Note: `mobile-app/android` is gitignored; a remote CI/prebuild checkout must get
  1.17.1 / versionCode 60 from `app.json`.

---

## 4. Exact Android build state

`release.ps1 -PreflightOnly` **passed** (keystore present, build.gradle reads
`keystore.properties`, fingerprint guard expected
`f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644`).

The full script was started with:

```powershell
powershell -ExecutionPolicy Bypass -File 'E:\C drive\FrogPaper\FrogPaperWebsite\tools\release.ps1' `
  -AndroidDir 'E:\C drive\FrogPaper\FrogPaperMobile\mobile-app\android' `
  -OutFile 'E:\C drive\FrogPaper\FrogPaperMobile\FrogPaper-release-signed.apk'
```

It was cancelled at the tool level around 12:00:41, **but the Gradle daemon
finished packaging the APK at 12:00:44**. Full log: `build-1.17.1.log` (repo
root, ends at `compileReleaseArtProfile` — no `READY TO UPLOAD` line).

**The built APK exists and is valid:**
- Path: `E:\C drive\FrogPaper\FrogPaperMobile\mobile-app\android\app\build\outputs\apk\release\app-release.apk`
- Size: 79,977,338 bytes
- `aapt dump badging`: `versionCode='60' versionName='1.17.1'`
- `apksigner verify` → **exit 0**
- Signer DN: `CN=FrogPaper, OU=Mobile, O=FrogPaper, L=Edmonton, ST=Alberta, C=CA`
- Certificate SHA-256: `f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644` (matches expected)
- APK SHA-256: `da737fe5e0b03fcfa5d32856447b83b5faf81abf0f429607cb155328a59cbc0b`

`release.ps1` steps 3 (signature guard) and 4 (copy to OutFile) did **not** run,
so `FrogPaper-release-signed.apk` in the repo root is still the 1.17.0
versionCode 59 file (12/4/2026) — never upload that one.

### Two ways to finish the APK (pick one)

**Option A — fast, no rebuild (recommended to save time/credits):** re-run the
verification yourself, then copy the existing APK over the root file:

```powershell
$apk = 'E:\C drive\FrogPaper\FrogPaperMobile\mobile-app\android\app\build\outputs\apk\release\app-release.apk'
$aapt = 'C:\Users\alive\AppData\Local\Android\Sdk\build-tools\36.0.0\aapt.exe'
$apksigner = 'C:\Users\alive\AppData\Local\Android\Sdk\build-tools\36.0.0\apksigner.bat'
& $aapt dump badging $apk | Select-Object -First 1      # expect versionCode='60' versionName='1.17.1'
& $apksigner verify --print-certs $apk                    # expect CN=FrogPaper + fingerprint f59a17...
(Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLower()
Copy-Item -LiteralPath $apk -Destination 'E:\C drive\FrogPaper\FrogPaperMobile\FrogPaper-release-signed.apk' -Force
```

**Option B — full script rerun (rebuilds for a few minutes, then runs the
official guard and staging):**

```powershell
powershell -ExecutionPolicy Bypass -File 'E:\C drive\FrogPaper\FrogPaperWebsite\tools\release.ps1' `
  -AndroidDir 'E:\C drive\FrogPaper\FrogPaperMobile\mobile-app\android' `
  -OutFile 'E:\C drive\FrogPaper\FrogPaperMobile\FrogPaper-release-signed.apk'
```

If you rebuild, the APK SHA-256 changes — use the new hash everywhere below.
(Note: the script deletes the existing `app-release.apk` at the start of a rerun.)

---

## 5. Remaining tasks

### A. Publish the GitHub release
1. Create release tag **`v1.17.1`** on `sunnyskyess420/frogpaper-mobile` (`main` at `7fda4aa`).
2. Title: `FrogPaper Mobile 1.17.1` (or similar).
3. Upload `FrogPaper-release-signed.apk` (the 1.17.1 one!) as the release asset.
4. Description: paste `docs/RELEASE_NOTES-v1.17.1.md` with the placeholder
   `APK SHA-256` line replaced by the hash of the uploaded APK.

### B. Fill in the APK hash in the repo docs
- In `docs/RELEASE_NOTES-v1.17.1.md`, replace
  `APK SHA-256: <!-- fill in from the signed build output -->` with the hash.
- Commit + push to `main` (`sunnyskyess420/frogpaper-mobile`).

### C. Update the website (`E:\C drive\FrogPaper\FrogPaperWebsite`, branch `main`)
Follow the pattern of commit `273e516` ("Android 1.17.0: version, notes and APK SHA-256").
Use the hash of the APK actually uploaded.

**`downloads.html`:**
- line ~66: `"softwareVersion": "1.17.0"` → `"1.17.1"`
- line ~156: `data-android-version>v1.17.0` → `v1.17.1`
- line ~179: `data-android-sha256` value → new hash (the file uses uppercase)

**`index.html`:**
- line ~81: `"softwareVersion": "1.17.0"` → `"1.17.1"` (leave line ~45's Windows `"1.12.0"` alone)
- all `data-android-version` spans: `v1.17.0` → `v1.17.1` (lines ~169, 256, 377, 378, 764, 901)
- all `data-android-sha256` values → new hash, uppercase (lines ~380, 471, 787)
- "What's new" block (~764–787): update heading span (auto), lede and 4 release
  cards to describe 1.17.1 — centred focal point so home-screen icons no longer
  cover the subject, backend 1.9.47, applies to all engines, prompt-only change;
  update the APK SHA-256 line.
- version history (~790–792): change `Android version history · 14 releases` →
  `15 releases`; add a new first `<li>` before the v1.17.0 one:
  ```html
  <li><a href="https://github.com/sunnyskyess420/frogpaper-mobile/releases/tag/v1.17.1" target="_blank" rel="noopener" data-release-tag="v1.17.1" data-release-repo="frogpaper-mobile"><span class="version-tag">v1.17.1</span><span class="version-title">Centered focal point for phone home screens <span class="version-downloads" data-release-downloads></span></span><span class="version-date">December 2026</span></a></li>
  ```
- static size text stays `76 MB` (79,977,338 bytes ≈ 76.3 MiB); `site.js` refreshes
  version/size/SHA from the GitHub API once the release is live, the static
  values are fallbacks.
- Optional check: `node_modules` is not installed; `npm install` then
  `npm run validate:html` (skip if conserving time — just grep for old
  `v1.17.0` / old SHA / `F5980FB6...` afterwards).
- Commit + push `main` on `sunnyskyess420/frogpaper-website`.

### D. Quick final verification
- `https://github.com/sunnyskyess420/frogpaper-mobile/releases/latest` shows v1.17.1
  with `FrogPaper-release-signed.apk`.
- Website `index.html` / `downloads.html` contain no stale `v1.17.0` fallback
  text or old hash `F5980FB618EF2DE5D7793B9CECDFB518556C2800F7634E7AC24A23AD04E4E526`.
- (Optional) `/api/health` still reports backend `1.9.47`.

---

## 6. Cautions

- Do **not** upload the root `FrogPaper-release-signed.apk` as it stands: it is still 1.17.0 (versionCode 59).
- Do **not** rebuild when unnecessary — the signed 1.17.1 APK already exists at the Gradle output path above; Option A is enough.
- `check:theme`'s 2 failures are pre-existing and documented; don't expand scope to fix them.
- Never commit keystore files or `keystore.properties` (both live only in the gitignored `android/` folder).
- Other repo docs (`docs/START_HERE_TOMORROW.md`, `docs/audit_2026-10-18.md`) contain older version numbers on purpose (historical snapshots) — leave them.
