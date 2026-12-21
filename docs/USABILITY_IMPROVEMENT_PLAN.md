# FrogPaper Mobile — Usability Improvement Plan

**Scope:** one focused pass of about **200 credits** (planned 185 + 15 buffer)
**Prepared:** 21 December 2026 · for app 1.18.0 (versionCode 63)
**Status:** draft for approval — nothing here is built yet

---

## 1. What "easier to use" means here

FrogPaper already does a lot (prompt generation, the Build screen, gallery,
themes, offline queue, chat, wallpaper rotation). Ease of use now is mostly
about **removing decisions and words**, not adding features. Every change in
this plan must pass these five tests:

1. **One obvious next step per screen.** The biggest or most likely action is
   the only filled button; everything else is quiet.
2. **Plain words.** No server URLs, version numbers, "AI Engine", "Quick
   negatives" or "Sessions" as the first thing a new user meets. If a 12-year-old
   or a grandparent would pause on a label, it gets renamed or moved.
3. **Nothing can be lost or triggered by accident.** Text is kept as typed,
   destructive actions keep their undo/confirm, and one-tap "make it again"
   buttons show that something is happening.
4. **Touch first.** Main buttons and controls at least 44–48dp, icon-only
   controls labelled for TalkBack, usable with Android font scale at 1.3×.
5. **No dead ends.** Offline, empty and error states always say what happened
   in one plain sentence and offer one button to move forward.

No new libraries, no backend changes, no redesign of the look or the six
themes. All 28 existing `check:*` suites stay green after every step.

---

## 2. Where the app stands today (grounded snapshot)

| Screen | What's there now | Usability note |
|---|---|---|
| **Home** | Mascot hero, backend status card, three action cards (Generate a wallpaper, Browse gallery, New wallpaper now), pull-to-refresh | Status card prints raw server URL, image count and version (`https://…  \| 12 images \| v1.9.47`); offline says "Check Settings for connection options" |
| **Generate** | "Describe your wallpaper" box (600 chars), rows for *Build a prompt from options* and *Sessions*, Surprise me, AI Engine, More options, Quick negatives, Generate wallpaper; results with Save to device / Set as wallpaper / Open gallery / Generate again / Recent prompts | The most important screen also holds the most secondary rows above the Generate button |
| **Gallery** | Grid, search, sort, favourites filter, tags, upload, import-from-SD, long-press action sheet, undo delete | Best actions live behind long-press (invisible); upload/import sit next to search and sort |
| **Detail** | Source, Made with, Dimensions, Added, Prompt, Avoided; Save to device, **Set wallpaper on…**, **Set as wallpaper**, Share, Add text, Generate again, Delete; swipe + pinch zoom | Two wallpaper buttons read almost the same; eight actions compete |
| **Build** | Recipe, Sessions, Preview, Check prompt, Use this prompt, Clear all, Recent, Recipes, Strengthen suggestions; ~1,950 lines of UI | Powerful but dense; *Use this prompt* can scroll out of reach |
| **Prompt history** | Newest-first list; **Make again** fires a generation immediately; **Edit** loads it into Generate | "Make again" is an accidental tap away from starting a job |
| **Community chat** | Embedded Pond web page in its own bottom tab (new in 1.18.0) | Fine as is |
| **Settings** | Prompt history entry at top; collapsible cards: Connection, Appearance, Wallpaper, Offline, Optional AI keys, Help, About & diagnostics | Good structure; technical detail belongs in About & diagnostics |
| **Welcome tour** | 4 slides: Welcome / Type it, or roll it / Your first one may take a minute / Keep the ones you like | Written before the 1.18.0 tabs + Settings changes; can't be replayed |

Other facts that matter: default theme is Halloween (six themes available);
roughly 64 accessibility props across the screen and component code; Android
phone in use is a Galaxy S24 FE (serial `R5CXC1MSVSM`, not visible to ADB at
last check).

---

## 3. Findings and fixes, in priority order

Effort key: **S** ≈ 5–10 credits · **M** ≈ 15–25 · **L** ≈ 35+

| # | Finding (where) | Fix | Effort |
|---|---|---|---|
| **U1** | **Home status card talks like a server log.** Raw URL, count and version; offline points at Settings. | Headline in plain words: "Server is awake" / "Server is napping — this can take up to a minute"; one short second line with only what the user cares about ("12 wallpapers ready"). When offline: one sentence + a **Try again** button. Move URL, count and version to *Settings → About & diagnostics*. | S |
| **U2** | **Welcome tour predates 1.18.0.** No mention of the bottom tabs or where Prompt history lives; no way to replay it. | Refresh the last two slides with the current layout (bottom tabs incl. Chat; Prompt history in Settings). Add **Show the welcome tour** under *Settings → Help*. | S |
| **U3** | **"Make again" in Prompt history fires immediately.** One mistap starts a generation. | Make **Edit** the filled/default action (loads prompt into Generate, user presses Generate), demote **Make again** to a small secondary button with an inline "Starting…" state. | S |
| **U4** | **Generate puts secondary rows before the main action.** Build a prompt, Sessions, Surprise me, AI Engine, More options and Quick negatives all sit above/beside the box. | Keep the prompt box and the **Generate wallpaper** button as the loudest things. Fold *Quick negatives* inside **More options**. Turn *AI Engine* into a compact "Engine: Free · change" row that opens a sheet. Group *Build a prompt from options* + *Sessions* as two quiet rows under the box. Keep **Surprise me** visible on the box. | M |
| **U5** | **After generating, the next step isn't obvious.** Save to device / Set as wallpaper / Open gallery / Generate again look equal. While generating, the button doesn't protect against double taps. | Result card: one filled **Set as wallpaper**, a secondary row **Save to device · Share · Generate again**, *Open gallery* as a text link. While working: button shows "Painting… 0:32" and is disabled; no duplicate job from a double tap. | M |
| **U6** | **Detail has two near-identical wallpaper buttons** ("Set wallpaper on…" vs "Set as wallpaper") among eight actions. | Give them distinct plain labels (e.g. **Set as wallpaper** = do it now; **Choose screen…** = opens the home/lock/both picker) or merge into one flow with the picker. Keep *Set as wallpaper* filled; put Share / Add text / Generate again into one row of equal secondary buttons; Delete stays alone at the bottom with its confirm. | M |
| **U7** | **Gallery hides its best actions behind long-press.** Upload and Import-from-SD sit beside search and sort. | Add a visible **⋯** on each tile (opens the same action sheet). Keep search visible. Move Upload / Import into a single **+** button. Keep sort, favourites and tags as one chip row. | M |
| **U8** | **Empty and error states are inconsistent.** Some failures are technical; empty screens may not offer a next step. | Audit every request-driven screen; for the worst 3–4, show one plain sentence and one button: Gallery empty → "No wallpapers yet" + **Generate your first**; History empty → "Prompts you make show up here" + **Go to Generate**; network failure → "Couldn't reach the server" + **Try again**. Raw error text stays in About & diagnostics. | M |
| **U9** | **Accessibility and touch targets.** ~64 a11y props across all screens; icon-only controls (dice, close ✕, chevrons, tiles) may be small or unlabelled. | Pass over every screen: `accessibilityRole="button"` + `accessibilityLabel` on every icon-only control, hit slop to ≥ 44–48dp, no colour-only meaning; check text at font scale 1.3× does not clip. | M |
| **U10** | **Build is the heaviest screen** for a first-time user (dozens of dropdowns, recipes, sessions, prompt check, strengthen). | Only if Phase 4 has budget left: sticky bottom bar with **Use this prompt** always visible, a one-line "1 Pick a few options → 2 Preview → 3 Use this prompt" hint at top, recipes/sessions collapsed by default. If not done, leave as is — it is a power screen reached on purpose. | L |

---

## 4. Phased plan and credit budget

Each phase ends with all checks green, a short note of what changed, and a
single commit. You can stop after any phase without leaving the app half-done.

| Phase | Contents | Credits |
|---|---|---|
| **0. Confirm & baseline** | Agree wording and choices with you; note current tap counts on the phone for the five tasks in §6. No code. | **15** |
| **1. Plain words & safety** | U1 Home status card · U2 welcome tour + replay entry · U3 Prompt history "Edit" first | **45** |
| **2. Generate → result → Detail flow** | U4 Generate declutter · U5 result card hierarchy + busy/duplicate-tap guard · U6 Detail action cleanup | **55** |
| **3. Gallery, empty and error states** | U7 tile ⋯ + "+" menu + chip row · U8 plain empty/error states (worst 3–4) | **45** |
| **4. Accessibility pass** | U9 labels, hit sizes, font-scale check (U10 Build only if ≥ 35 credits remain — otherwise listed as "next time") | **25** |
| **Buffer** | Fixes after on-phone testing, README/check-count updates | **15** |
| **Total** | | **200** |

**If you only do three things:** U1 (plain Home status), U5 (clear next step
after generating), U7 (visible ⋯ on gallery tiles) — about 55 credits and the
biggest drop in "what do I press now?" moments.

---

## 5. How every change is checked

- **Automated:** update the matching suite for each change and run all 28
  `check:*` suites after every phase:
  - U1 Home/Settings text → `check:screens` (Home card assertions, Settings entry)
  - U2 tour → `check:welcome`
  - U3, U5, U6 → `check:screens`
  - U4 → `check:screens` + `check:ui` where the same wording is asserted
  - U7 → `check:galleryfilters` + `check:screens`
  - U8 → `check:offline`, `check:errorlog`, `check:screens`
  - U9 → `check:theme` (stylesheet conventions) + `check:screens` mount pass
  - README test table counts updated whenever a count changes; `check:versions` stays 8/8.
- **Build:** only after a phase is complete, one unsigned-free signed test
  build via `FrogPaperWebsite\tools\release.ps1` (same release key), then
  `adb -s R5CXC1MSVSM install -r` when the phone is visible to ADB. No GitHub
  release or version bump until you say so.
- **On the phone:** the five-task script below on the Galaxy S24 FE. Any task
  that needs more taps than listed, or needs a second look, is a defect for the
  next phase.

---

## 6. Five-task phone test (baseline now, repeat after each phase)

| Task | Steps that should be enough | Target |
|---|---|---|
| T1 · First wallpaper | Home → **Generate a wallpaper** → type prompt → **Generate wallpaper** | ≤ 3 taps + typing |
| T2 · Use the result | On the result: **Set as wallpaper** → confirm | 1 tap + system dialog |
| T3 · Find an old wallpaper | Home → **Browse gallery** → tap tile → **Set as wallpaper** | 3 taps |
| T4 · Reuse an old prompt | Settings → **Prompt history** → **Edit** → **Generate** | 4 taps |
| T5 · Turn rotation off | Settings → **Wallpaper** → **Off** | 3 taps |

Extra pass: airplane mode → tap Generate → the app should say in plain words
what happened and what it will do (queue for later), with one button.

---

## 7. Out of scope (not in these 200 credits)

- Backend changes (Render API, image generation).
- New features or screens; new dependencies; visual redesign or new themes.
- Renaming Build-screen concepts deeply (recipes, sessions) beyond the
  light-touch U10 collapse.
- Version bump, GitHub release, website update — a separate step once the
  usability work is approved and tested.

---

## 8. Risks and guardrails

| Risk | Guardrail |
|---|---|
| Copy changes break tests that assert old labels | Update tests in the same commit; never delete a check to make it pass |
| Moving controls (e.g. AI Engine) hides something power users need | Keep every existing capability reachable in ≤ 1 extra tap; no feature removed |
| Unclear what "Set wallpaper on…" actually does | Confirm on phone in Phase 0 before renaming; if it only picks home/lock/both, phrase as **Choose screen…** |
| Phone not reachable by ADB | Automated checks still gate every phase; phone test is done as soon as the device shows up |
| Credits run short | Phases are ordered by impact; stopping after any phase leaves the app consistent and shippable |
