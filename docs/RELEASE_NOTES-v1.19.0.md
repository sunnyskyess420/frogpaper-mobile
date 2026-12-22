# FrogPaper Mobile 1.19.0

A usability pass across the whole app — plainer words, fewer taps to the
thing you came for. App-only release; the backend is unchanged at 1.9.47.

## Highlights

- **Build screen simplified** — one-line "1 pick → 2 preview → 3 use" hint,
  **Use this prompt pinned at the bottom** (never scrolls away), and the
  power features (Recipe, Sessions) moved below the everyday pickers.
- **Christmas pack is now on the Build screen** — a visible Off/On switch
  right above the pickers it controls, with a plain explanation. It was
  buried in Settings → Appearance in 1.17.0; your saved choice carries over.
- **Gallery header consolidated** — sort, bucket and ratio filters live in
  one *Sort & filter* sheet showing the active choices; Upload image moved
  into a compact **+** menu on the count line.
- **Detail actions moved up** — Set as wallpaper, Save to device, Share, Add
  text and Generate again now sit directly under the image instead of below
  the (potentially huge) prompt and Avoided info.

## Everyday flows

- **Home** shows plain status — "Server is awake / Server is napping" with a
  Try again button when offline; raw URL and version moved to
  Settings → About & diagnostics.
- **Welcome tour** refreshed — names the bottom tabs (Home, Generate,
  Gallery, Chat, Settings) and Prompt history; replayable from Help.
- **Prompt history** — Edit (loads into Generate, runs nothing) vs
  Make again (disabled while a tap is in flight).
- **Generate** — engine picker folded into one row, clearer result card
  (Set as wallpaper is the single filled action), "Painting… Ns" state.
- **Gallery** — every tile has a visible ⋯ button (same sheet as
  long-press), empty states offer a next step, accessibility labels added.
- **Help** — *How to build a prompt* rewritten to match the current screen.

## Verification

- All 28 `check:*` suites pass (check:ui 139, check:screens 61,
  check:builder 93, check:recipes 117, and the rest).
- Signed with the FrogPaper release key; installs over 1.18.0 keeping data.
- Dogfooded on-device (Moto G Play 2024) during the pass.

**APK SHA-256:** `c3520672e6b520fd107c1e3cef611971d664a81c2bc728a04d4f38ee4b6cdf09`
