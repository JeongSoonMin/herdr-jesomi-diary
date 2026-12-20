# herdr-jesomi-diary

A cozy pastel **Diary Card** layout and theme pack for [Herdr](https://herdr.dev) featuring **Jesomi** (Maltipoo puppy), dot-grid corner-sticker wallpaper, rounded floating diary cards in the sidebar, pill tabs, and a live agent-reactive **Jesomi Buddy** widget.

![Jesomi Pastel Diary](preview.png)

## Quick Install (via Herdr Agent)

Ask your agent inside Herdr:

> Read `~/.config/herdr-app/AGENTS.md`, then add this layout: `herdr.dev/layouts/JeongSoonMin/herdr-jesomi-diary`

*(Or pass the GitHub repository URL `https://github.com/JeongSoonMin/herdr-jesomi-diary`.)*

## Manual Installation

Copy the repository folders into `~/.config/herdr-app/` (never overwrite existing personal files if names clash):

1. `layouts/jesomi-diary.json` & `layouts/jesomi-diary.png` → `~/.config/herdr-app/layouts/`
2. `themes/jesomi-diary-dark.json` & `themes/jesomi-diary-light.json` → `~/.config/herdr-app/themes/`
3. `backgrounds/jesomi-diary-dark.png` & `backgrounds/jesomi-diary-light.png` → `~/.config/herdr-app/backgrounds/`
4. `mods/jesomi-buddy/`, `mods/jesomi-tabs/`, `mods/jesomi-pane/`, `mods/jesomi-tree/`, `mods/files-editor/` → `~/.config/herdr-app/mods/`
5. Verify mods & switch layout:
   ```sh
   herdr-app check ~/.config/herdr-app/mods/jesomi-buddy
   herdr-app check ~/.config/herdr-app/mods/jesomi-tabs
   herdr-app check ~/.config/herdr-app/mods/jesomi-pane
   herdr-app check ~/.config/herdr-app/mods/jesomi-tree
   herdr-app check ~/.config/herdr-app/mods/files-editor
   herdr-app do layout.switch '{"name":"jesomi-diary"}'
   ```

Switch between your layouts anytime with `Cmd+Shift+L` (macOS) or `Ctrl+Shift+L`.

## Features

- **Pastel Diary Cards:** `Spaces`, `Agents`, and `Jesomi Buddy` each sit inside rounded `10px` frosted diary cards separated by `8px` gaps, letting the corner stickers peek gently around them.
- **Day & Night Diary Wallpapers:** Dark cocoa-plum (`#211b20`) and cream milk-paper (`#fcf8f0`) dot-grid backdrops switchable under **Settings → Look → Wallpaper**.
- **Automatic Dark / Light Themes:** Matched `jesomi-diary-dark` and `jesomi-diary-light` palettes accented with Jesomi's pastel blue bow tie (`#9ec5f5` / `#5288d4`).
- **Live Opacity Controls (`Settings → Look`):**
  - **Terminal opacity** (`65%` / `78%` / `87%` / `95%` / `100%`) synced with translucent `jesomi-pane` headers.
  - **Panel opacity** (`Dark 55%/75%/88%`, `Light 75%/88%`, `Solid`) adjusting all diary cards, sidebar, and right panel together.
- **Jesomi Buddy Companion (`mods/jesomi-buddy`):** Reacts live to `agents()` status (`working` stroll, `done` waving, `blocked` confused `?`, `idle` bow-tie ready pose—hover edit icon, right-click, or use `Rename Jesomi companion` in the palette to rename your companion).
- **Pill Tabs & Clean Panes (`mods/jesomi-tabs`, `mods/jesomi-pane`):** Floating rounded pill tabs, `Files` / `Changes` / `Commands` toolbar pills, and rounded git branch badges.

> **Light mode tip:** While terminal and UI colors switch automatically with your OS appearance, wallpaper images and translucent panel tints are chosen via layout options. In Light mode, open **Settings → Look** and set **Wallpaper** to **Day** and **Panel opacity** to **Light** (or choose **Solid** for fully automatic dark/light colors).

## Companion Mods

This layout ships completely self-contained using Herdr's built-in `sheet-side` and `changes` panels plus the bundled `files-editor` Files panel (editable text previews, image preview, Save button / ⌘S, and right-click actions: open in the default app or Finder, copy path/contents, new file or folder, rename, duplicate, move to Trash). If you also use [herdr-macmon](https://github.com/JeongSoonMin/herdr-macmon) or [herdr-llmon](https://github.com/JeongSoonMin/herdr-llmon), you can add their blocks as additional diary cards in `sidebar-lists` in your local copy.

## License

Licensed under the [MIT License](LICENSE).
