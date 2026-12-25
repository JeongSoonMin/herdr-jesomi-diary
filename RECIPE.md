# Jesomi Pastel Diary

A cozy pastel diary for Herdr: Jesomi (a fluffy white Maltipoo puppy with light-brown drooping ears and a pastel blue bow tie) sits on dot-grid stationery wallpaper, the sidebar holds rounded floating diary cards, and pill tabs, live companion art and automatic dark/light themes keep the workspace feeling like a quiet notebook.

![Jesomi Pastel Diary](preview.png)

## What you see

- **Window backdrop (`background`):** A full-bleed `cover` dot-grid stationery wallpaper with tiny watercolor Jesomi, paw-print, star-wand, and flower stickers tucked strictly into the outer corners (`backgrounds/jesomi-diary-dark.png` on cocoa-plum `#211b20`; `backgrounds/jesomi-diary-light.png` on cream milk-paper `#fcf8f0`).
- **Left sidebar (`268px` wide, `min: 44`, `max: 480`, `#19141899`):**
  - **Top bar (`46px`):** Window-draggable header with macOS traffic lights (`[12, 16]`) and sidebar toggle (`sheet-side` `part: "top"`).
  - **Diary card stack (`sidebar-lists`):** `padding: [4, 8]`, `gap: 8`, no divider—each list sits inside its own rounded `10px` card (`background: #2b242ae0`, `1px` `border`). The `spaces` card is `mods/jesomi-tree`: each space folds/unfolds (chevron, state persisted; the active space opens by default) onto its tabs, and each tab onto its panes — click a row to select/focus it there, double-click a tab to rename, right-click for the usual space/tab menus. A checkbox-style switch beside `+` toggles **auto-expand** (on by default): with it off, selecting or activating a space no longer unfolds its tree — only manual chevron clicks open it (`localStorage` key `jesomi-tree.auto-open`, `"0"` = off). `agents` stays `sheet-side`. In rail mode (< 160px) the tree degrades to plain space marks.
  - **Jesomi Buddy diary card (`jesomi-buddy-wrap` `58px`):** Wrapped with `padding: [4, 8]`, hosting `jesomi-buddy` (`variant: "diary"`, `bare: true`) inside a matching `10px` rounded card (`#2b242ae0`, `1px` `border`). Collapses to a `26×26px` avatar + corner dot in rail mode (`< 160px`).
  - **Footer (`32px`):** Machine picker and Settings button (`sheet-side` `part: "foot"`).
- **Right workspace (`work`):**
  - **Tab bar (`46px`, `jesomi-tabs`):** Vertically centered rounded pill tabs—active tab `30px` tall (`radius: 9`) with a `1px` `accent` border (`#9ec5f5` dark / `#5288d4` light), inactive tabs `28px` tall (`radius: 8`), `+` pill button, and `Files` / `Changes` / `Commands` pill toggles.
  - **Terminal sheet (`main`):** Rounded `11px` panes separated by `8px` gaps, `1px` `border`, `1px` `accent` focus outline, `0.18` veil on unfocused panes, and `0.87` `terminal_opacity`. Each pane uses a `32px` translucent `jesomi-pane` header showing the program icon, title, folder path, and a rounded git branch pill.
  - **Side panel (`panel`, `368px` wide, hidden by default):** Translucent `11px` rounded container (`#211b20e0`) hosting `files-editor` and `changes` (`bare: true`).

## How it behaves

- **Automatic Dark/Light themes:** Root `"theme": { "dark": "jesomi-diary-dark", "light": "jesomi-diary-light" }` pairs Jesomi's bow-tie sky blue (`#9ec5f5` / `#5288d4`) with cocoa-latte (`#211b20`) and milk-paper (`#fcf8f0`) surfaces.
- **Jesomi Buddy states:** Reads `agents()` live in priority order:
  - `blocked` → `art/confused.png` (`"Needs your help!"`, pulsing `blocked` dot); clicking runs `agent.focus` on the first blocked agent.
  - `done` → `art/wave.png` (`"All done! ✨"`, `done` dot); clicking focuses the first done agent.
  - `working` → `art/walk.png` (`"Casting code magic... ✨"`, pulsing `working` dot); clicking focuses the first working agent.
  - `idle` → `art/bowtie.png` (`"Ready to help 🎀"` / `"You've got this! 🐾"` / `"Snack break soon? ✨"`); clicking cycles lines.
- **Custom companion name:** Hovering the card reveals a pencil icon (the mod's own vendored `mods/jesomi-buddy/art/square-pen.svg`), right-clicking the card or rail avatar, or running `Rename Jesomi companion` in the Command Palette (`mod.open` for `jesomi-buddy`) opens a `320×184` rename dialog (`InputState` + `Save` / `Cancel`, `Esc` to close). Leaving it blank resets to `"Jesomi"`; the custom name persists via `shared("jesomi.name")` / `setShared("jesomi.name", ...)`.
- **Settings → Look options:**
  - `Wallpaper`: switches `root.background` between `Night · Cocoa Diary` (`jesomi-diary-dark.png`), `Day · Cream Diary` (`jesomi-diary-light.png`), and `Solid · Theme Color` (`"chrome"`).
  - `Terminal opacity`: `65%`, `78%`, `87%`, `95%`, `100%` (patches `root.terminal_opacity` and syncs `jesomi-pane` header alpha via `layoutOptions().terminal_opacity`).
  - `Panel opacity`: `55%`, `75%`, `88%`, `100% · Solid Theme` — one setting for both appearances (patches `sidebar`, `spaces`, `agents`, `jesomi-buddy`, and `panel` backgrounds together; the alpha comes from the theme's `chrome_55/75/88`, `panel_55/75/88` and `surface_55/75/88` tokens).
  - `Pane gaps`, `Sidebar button`, `Space marks`, `Helpers`: adjust spacing and `sheet-side` behavior.

## Built from

- **Layout:** `layouts/jesomi-diary.json` (`root` row → `sidebar` column + `work` column; `titlebar: "none"`, `traffic_lights: [12, 16]`, `terminal_padding: [8, 16]`, `terminal_line_height: 1.15`).
- **Themes:** `themes/jesomi-diary-dark.json` and `themes/jesomi-diary-light.json` — base tokens are 6-digit `#rrggbb`; the translucent `chrome_55/75/88`, `panel_55/75/88` and `surface_55/75/88` variants are 8-digit `#rrggbbaa` (the app accepts both; a fresh build must keep the alpha variants exactly as shipped or the layout's background references break).
- **Custom mods:**
  - `mods/jesomi-buddy/` (`mod.json`, `main.js`, `art/{sleep,bowtie,muffler,walk,wave,confused}.png` + vendored `art/square-pen.svg`) using `agents`, `layout`, `props`, `run`, `theme`.
  - `mods/jesomi-tree/` (`mod.json`, `main.js`) — sidebar space→tab→pane tree with an auto-expand on/off switch; uses `spaces`, `panes`, `run`, `openOverlay`, `theme`, `layout`, `shared`, `setShared`, `layoutOptions`, `checking`. Reuses the shipped `space.colors` store and the sheet-side space menu / tab menu overlays.
  - `mods/jesomi-tabs/` (`mod.json`, `main.js`, `sidebar.js`, `icons/terminal.svg`) using `spaces`, `panes`, `checking`, `run`, `openOverlay`, `theme`, `window`, `shared`, `setShared`, `layout`, `settings`, `nextCommand`. The panel pills toggle the layout's `panel` stack via `layout.select/show/hide`, and `nextCommand` also drives them from key bindings (`jesomi-tabs.<panel-id>`); the Commands pill's icon is vendored inside the mod (`icons/terminal.svg`), so the tab bar never depends on agent-cmdlog being installed. The `graph` and `commands` pills are offered only when the live layout actually mounts those blocks (git-graph / agent-cmdlog), so the buttons never appear on machines that don't have them.
  - `mods/jesomi-pane/` (`mod.json`, `main.js`) using `panes`, `props`, `run`, `theme`, `home`, `layoutOptions`.
  - `mods/files-editor/` (`mod.json`, `main.js`, pure `compat.js` helpers, folder/file SVGs) — editable drop-in replacement for the shipped read-only Files panel in this layout's `files` block: focused-pane folder tree with git status marks and live watch refresh; text files open in an editable syntax-highlighted editor (dirty dot, Save button, or `cmd-s` via `"layout:jesomi-diary": {"cmd-s": "files-editor.save"}` in keys.json) saving through `writeTextFile`'s stale-check (a file changed on disk since opening is rejected with a notice); files above ~512 KB open read-only (`readTextFile` caps at 1 MiB, so a truncated buffer must never be savable). Image previews copy the file into `data/files-editor/imgcache/` (keyed by path+mtime+size, capped at 100 entries and pruned at load) and render contain-fit — local files only; Sizes come from SVG viewBox parsing and PNG/JPEG/GIF/BMP header parsing in `compat.js`, with macOS `sips` as the fallback for other formats. Right-clicking a row (or the empty tree) opens a context menu — Open, Open in Default App / Open in Finder (this computer only), Copy Relative/Absolute Path or Name, Copy Contents (text under 512 KB), New File/Folder, Rename…, Duplicate, Move to Trash… and Refresh, with ↑/↓/Enter/Esc keys; the popup is the same mod opened with `props().menu`, its create/rename/trash dialogs use `props().dialog`, and each action ends by sending `files-editor.refresh` to the panel. Every local file operation has a Windows branch — folder listing/creation/duplication and image caching through native `fs`, stat/rename/trash through PowerShell (`Move-Item` and the Recycle Bin) — skipped under WSL, where Herdr runs exec in the distro and the sh/xdg-open paths take over — so the mod works wherever Herdr runs; git status marks need `git` on PATH and are silently skipped without it. Using `fs/promises`, `spaces`, `panes`, `focused`, `exec`, `readTextFile`, `writeTextFile`, `watchFolder`, `theme`, `settings`, `window`, `props`, `appHome`, `notify`, `checking`, `nextCommand`, `openOverlay`, `closeOverlay`, `run`.
- **Shipped mods used:** `sheet-side`, `files`, `changes`, `pane` icons (`mods/pane/*.svg`), `workspace-chrome` icons, `tabs` window caption icons.
- **Assets:** `backgrounds/jesomi-diary-dark.png`, `backgrounds/jesomi-diary-light.png`, `layouts/jesomi-diary.png`.

## Watch out

- Every node ID referenced in `options.panel_opacity.set` (`sidebar`, `spaces`, `agents`, `jesomi-buddy`, `panel`) must exist in `layouts/jesomi-diary.json` (unknown node IDs cause Herdr layout validation errors).
- Theme hex: base tokens stay strict 6-digit `#rrggbb`; only the `chrome_55/75/88`, `panel_55/75/88` and `surface_55/75/88` translucent variants carry 8-digit alpha (the app accepts both forms — stripping the alpha breaks the layout's background references). Mod styles normalize 7- and 9-character hex strings through `withAlpha`.
- `jesomi-tabs` uses `layout.select` / `layout.show` / `layout.hide` on node IDs `panel` and `panel-body`, and `sidebar.js` toggles `sidebar` and `sheet-left-margin`—keep those IDs intact.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/jesomi-buddy`, `jesomi-tabs`, `jesomi-pane`, `jesomi-tree`, and `files-editor` all exit `0`.
- `herdr-app do layout.switch '{"name":"jesomi-diary"}'` switches cleanly and `herdr-app status` reports `"layout": "jesomi-diary"` with `"errors": []`.
- Changing `Wallpaper`, `Terminal opacity`, and `Panel opacity` in Settings → Look updates the diary backdrop and card translucency immediately without `layout.error`.
