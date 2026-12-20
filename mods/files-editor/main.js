// A file browser for the focused pane's folder with editable text previews,
// image previews and git status marks. Save: the header button or cmd-s
// ("files-editor.save" in keys.json). Open from a command: "open:<rel-path>".
// Right-click a row (or the empty tree) for a context menu; the same mod draws
// that popup and the create/rename/trash dialogs it opens, from props.
import * as fs from "fs/promises";
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, props, appHome, notify, checking, nextCommand, openOverlay, closeOverlay, run } from "herdr";
import { imageDims, windowsLiteral } from "./compat.js";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "svg", "gif", "webp", "bmp", "ico", "tiff"]);
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;
const MAX_EDIT_BYTES = 512 * 1024; // above this a file opens read-only (readTextFile caps at 1 MiB)
const CACHE_DIR = "data/files-editor/imgcache";

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;

// Windows has no POSIX shell, so local operations get native implementations below.
// `on` marks files on another machine — there the sh/exec paths stay the only option.
// WSL is the exception: the app is Windows, but Herdr runs exec in the distro, so the
// sh paths work there — and the native fs below cannot resolve the distro's Linux paths.
const isWinLocal = (on) => !on && window()?.platform === "windows" && !settings()?.wsl;

// cp -R equivalent for the Windows-local duplicate path: the runtime fs surface has no
// copy or rename API, so directories are rebuilt recursively from their entries.
async function copyTree(src, dest) {
  const entries = await fs.readdir(src, { withFileTypes: true });
  await fs.mkdir(dest, { recursive: true });
  for (const entry of entries) {
    if (entry.isDirectory()) await copyTree(under(src, entry.name), under(dest, entry.name));
    else await fs.writeFile(under(dest, entry.name), await fs.readFile(under(src, entry.name)));
  }
}

async function directory(path, on) {
  if (isWinLocal(on)) {
    // readdir rejects when the path is absent or not a folder — the same contract as
    // the sh script's trailing `test -d` exit code.
    const entries = await fs.readdir(path, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      out.push({ name: entry.name, dir: entry.isDirectory() });
      if (out.length > 500) break; // same cap as the sh loop
    }
    return out;
  }
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "fe-dir", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

// mtime and size in one call — BSD/GNU stat on POSIX, a single PowerShell Get-Item on
// Windows (the runtime fs surface has no stat). Null when unreadable.
async function statInfo(path, on) {
  let text;
  if (isWinLocal(on)) {
    const script = `$ErrorActionPreference='Stop'; try { $i = Get-Item -LiteralPath ${windowsLiteral(path)} -Force; Write-Output ([Math]::Floor(($i.LastWriteTimeUtc - [datetime]'1970-01-01').TotalSeconds) + ' ' + $i.Length); exit 0 } catch { exit 5 }`;
    const r = await exec("powershell", ["-NoProfile", "-Command", script], { timeout: 10_000 }).catch(() => null);
    if (!r || r.code !== 0) return null;
    text = (r.stdout ?? "").trim();
  } else {
    const r = await exec("sh", ["-c", 'stat -f "%m %z" "$1" 2>/dev/null || stat -c "%Y %s" "$1" 2>/dev/null', "fe-stat", path], { on });
    if (r.code !== 0) return null;
    // GNU stat rejects `-f "%m %z"` (it means --file-system) and prints a filesystem
    // block before the `|| stat -c` fallback line, so keep only the "<epoch> <size>"
    // line — the last one — instead of the whole stdout.
    text = (r.stdout ?? "").split("\n").map(s => s.trim()).filter(s => /^\d+\s+\d+$/.test(s)).pop() ?? "";
  }
  const parts = text.split(/\s+/);
  if (parts.length < 2) return null;
  return { mtime: Number(parts[0]), size: Number(parts[1]) };
}

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function svgDims(text) {
  const vb = /viewBox\s*=\s*"([^"]+)"/.exec(text);
  if (vb) {
    const p = vb[1].trim().split(/[\s,]+/).map(Number);
    if (p.length === 4 && p[2] > 0 && p[3] > 0) return { w: p[2], h: p[3] };
  }
  const w = /<svg[^>]*\swidth\s*=\s*"([\d.]+)(?:px)?"/.exec(text), h = /<svg[^>]*\sheight\s*=\s*"([\d.]+)(?:px)?"/.exec(text);
  return { w: w ? Number(w[1]) : 0, h: h ? Number(h[1]) : 0 };
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

const baseName = path => path.split("/").pop() || path;
const dirName = path => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) || "/" : "");
const absPath = (root, path) => (path ? under(root, path) : root);

// The context menu's items, shared by the panel (for the popup's height) and
// the popup copy it opens. null is a separator.
function menuEntries(menu) {
  const local = !menu.on;
  const ext = menu.path.includes(".") ? menu.path.split(".").pop().toLowerCase() : "";
  const rows = [];
  const add = (id, label, icon) => rows.push({ id, label, icon });
  const sep = () => { if (rows.length && rows[rows.length - 1] !== null) rows.push(null); };
  if (menu.path) {
    if (!menu.dir) add("open", "Open", "file-text");
    if (menu.dir) {
      add("new-file", "New File…", "plus");
      add("new-folder", "New Folder…", "folder-plus");
    } else if (local) add("default", "Open in Default App", "square");
    if (local) add("reveal", menu.dir ? "Open in Finder" : "Reveal in Finder", "folder");
    sep();
    add("copy-rel", "Copy Relative Path", "files");
    add("copy-abs", "Copy Absolute Path", "files");
    add("copy-name", "Copy Name", "file-text");
    if (!menu.dir && !IMAGE_EXTS.has(ext)) add("copy-body", "Copy Contents", "files");
    sep();
    add("rename", "Rename…", "square-pen");
    add("duplicate", "Duplicate", "layers");
    add("trash", "Move to Trash…", "x");
    sep();
  } else {
    add("new-file", "New File…", "plus");
    add("new-folder", "New Folder…", "folder-plus");
    if (local) add("reveal", "Open in Finder", "folder");
    sep();
    add("copy-abs", "Copy Folder Path", "files");
    sep();
  }
  add("refresh", "Refresh", "spinner");
  return rows;
}
const menuHeight = rows => 12 + rows.reduce((n, row) => n + (row ? 28 : 9), 0);
const icon = name => `mods/workspace-chrome/${name}.svg`;

export default class FilesEditor extends View {
  init(_props, cx) {
    const p = props();
    if (p?.menu || p?.dialog) { this.initOverlay(p, cx); return; }
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.box = null; // the image pane's measured size
    // Under `herdr-app check` nothing else may start: no refresh (which would exec
    // git), no polling timer — the scheduler warns about stranded timer tasks.
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    this.pruneCache();
    // Keys: "files-editor.save" / "files-editor.open:<rel-path>" in keys.json.
    cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "save") this.save(cx); else if (c === "refresh") this.refresh(cx); else if (typeof c === "string" && c.startsWith("open:")) this.openCommand(c.slice(5), cx); cx.notify(); } });
  }

  // A popup menu or a dialog: no tree, no watching, no commands.
  initOverlay(p, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.at = 0; this.error = null; this.text = ""; this.input = null; this.inputFocused = false; this.pending = false;
    const d = p.dialog;
    if (!d || d.kind === "trash") return;
    this.text = d.kind === "rename" ? baseName(d.path) : "";
    this.input = InputState.new({ value: this.text, placeholder: d.kind === "rename" ? "" : d.folder ? "assets" : "notes.md" });
    if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    if (!checking()) { this.input.focus(); cx.timer.after(200, () => this.input?.focus()); }
  }

  // Keep the image cache small: at most 100 entries, evicting the oldest by mtime.
  // The cache is always local (appHome()), so fs.stat is available — the old readdir
  // order was filesystem hash order, which could evict recently made copies first.
  // Runs once at init, guarded by checking().
  async pruneCache() {
    try {
      const dir = `${appHome()}/${CACHE_DIR}`;
      if (!(await fs.exists(dir).catch(() => false))) return;
      const names = await fs.readdir(dir);
      if (names.length <= 100) return;
      const entries = await Promise.all(names.map(async name => {
        try { return { name, mtime: (await fs.stat(`${dir}/${name}`)).mtimeMs }; }
        catch { return { name, mtime: 0 }; }
      }));
      entries.sort((a, b) => b.mtime - a.mtime);
      for (const stale of entries.slice(100)) await fs.unlink(`${dir}/${stale.name}`).catch(() => {});
    } catch { }
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          try { await this.loadFolder(path, context); }
          catch (e) {
            if (!path) throw e;
            // A folder that was renamed or moved to the Trash: drop it from the
            // tree instead of failing the whole refresh. Any other failure
            // (permissions, say) still surfaces.
            const gone = isWinLocal(on)
              ? !(await fs.exists(under(cwd, path)).catch(() => false)) // stat-based probe; a path that became a file still surfaces the load error
              : await exec("sh", ["-c", 'test -d "$1"', "fe-dir-live", under(cwd, path)], { on })
                  .then(r => r.code !== 0).catch(() => false);
            if (!gone) throw e;
            this.folders.delete(path); this.entries.delete(path);
          }
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const st = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on }).catch(() => null);
          if (st?.code === 0) for (const entry of st.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        if (!this.current(context)) return;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // "files-editor.open:<rel-path>" — show a file, expanding its parents in the tree.
  openCommand(rel, cx) {
    const path = String(rel ?? "").replace(/^\.\//, "");
    if (!path || !this.context || path.startsWith("/") || path.split(/[/\\]/).includes("..")) return;
    let parent = "";
    for (const part of path.split(/[/\\]/).slice(0, -1)) { parent = parent ? `${parent}/${part}` : part; this.folders.add(parent); }
    this.show(path, cx);
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null; this.img = null;
    this.readonly = false; this.original = null; this.dirty = false; this.status = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    const ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "";
    cx.spawn(async cx => {
      try {
        if (IMAGE_EXTS.has(ext)) await this.showImage(path, ext, on, context);
        else await this.showText(path, root, on, ext, context);
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot open this file"; }
      finally { cx.notify(); }
    });
  }

  async showImage(path, ext, on, context) {
    const abs = under(this.root, path);
    if (on) { this.fileError = "Image preview works for files on this computer only"; return; }
    // Under WSL the app runs on Windows and the paths are the distro's: the native fs
    // (and sips, which would run inside the distro without sips installed) cannot read
    // them, so say so instead of failing with a format-shaped error.
    if (window()?.platform === "windows" && settings()?.wsl) { this.fileError = "Image preview is not available for WSL files"; return; }
    const info = await statInfo(abs).catch(() => null);
    if (!info || !Number.isFinite(info.size)) { this.fileError = "This file is no longer available"; return; }
    if (info.size > 100 * 1024 * 1024) { this.fileError = "Image is larger than 100 MB — not previewed"; return; }
    let w = 0, h = 0, bytes = null;
    if (ext === "svg") {
      const text = await readTextFile(abs).catch(() => null);
      const dims = svgDims(text ?? "");
      w = dims.w; h = dims.h;
    } else {
      // PNG/JPEG/GIF/BMP headers parse anywhere (compat.js); sips stays as the format
      // gate for everything else on macOS, where it exists.
      if (["png", "jpg", "jpeg", "gif", "bmp"].includes(ext)) bytes = await fs.readFile(abs).catch(() => null);
      const dims = bytes ? imageDims(bytes) : null;
      if (dims) { w = dims.w; h = dims.h; }
      else {
        const r = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", abs]).catch(() => null);
        const pw = /pixelWidth:\s*(\d+)/.exec(r?.stdout ?? ""), ph = /pixelHeight:\s*(\d+)/.exec(r?.stdout ?? "");
        if (!pw || !ph) { this.fileError = `Cannot preview ${ext.toUpperCase()} images on this system`; return; }
        w = Number(pw[1]); h = Number(ph[1]);
      }
    }
    if (this.file !== path || !this.current(context)) return;
    // image() resolves against the app folder, so cache a copy there, keyed by path+mtime+size.
    const name = `${hash(`${abs}|${info.mtime}|${info.size}`)}.${ext === "jpeg" ? "jpg" : ext}`;
    await fs.mkdir(`${appHome()}/${CACHE_DIR}`, { recursive: true });
    await fs.writeFile(`${appHome()}/${CACHE_DIR}/${name}`, bytes ?? (await fs.readFile(abs))); // reuse the header-read bytes when we have them
    this.img = { rel: `${CACHE_DIR}/${name}`, w: w || 300, h: h || 200, bytes: info.size };
  }

  async showText(path, root, on, ext, context) {
    const abs = under(root, path);
    const text = await readTextFile(abs, { on });
    if (this.file !== path || !this.current(context)) return;
    if (text === null) { this.fileError = "This file is no longer available"; return; }
    if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
    let large = false, value = text;
    if (text.length >= 950000) { // readTextFile caps at 1 MiB: check whether it truncated before offering edits.
      const info = await statInfo(abs, on).catch(() => null);
      large = !info || info.size > MAX_EDIT_BYTES;
      if (large && value.length > 400000) value = value.slice(0, 400000) + "\n… (file truncated — read-only preview)";
    }
    // writeTextFile writes on this computer only, so a remote file opens read-only:
    // saving it would otherwise write the same path locally — usually failing with a
    // misleading "changed on disk" error, or clobbering an unrelated local file.
    this.readonly = large || Boolean(on);
    const t = theme();
    this.original = text;
    this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: this.readonly, value, syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
    if (!this.readonly) this.code.on("change", (_e, cx) => { this.dirty = true; this.status = null; cx.notify(); });
  }

  save(cx) {
    if (!this.code || !this.file) return;
    if (this.readonly) {
      if (this.on && !this.dirty) notify({ title: "Remote file is read-only", body: `${this.file} lives on another machine. Saving would write to this computer's copy of the path, so the editor keeps remote files read-only.`, level: "info", timeout: 3200 });
      return;
    }
    const text = this.code.value(), abs = under(this.root, this.file), file = this.file, expected = this.original;
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(abs, text, expected); // rejects when the file changed on disk since it was opened
        if (this.file !== file) return;
        this.original = text; this.dirty = false;
        this.status = { level: "ok", text: "Saved" };
      } catch (err) {
        if (this.file !== file) return;
        const reason = String(err?.message ?? err ?? "unknown error");
        this.status = { level: "error", text: `Save failed — ${reason}` };
        notify({ title: "Could not save", body: `${file}: ${reason}`, level: "error", timeout: 3200 });
      } finally { cx.notify(); }
    });
  }

  // Right-click: the panel opens the popup; the popup copy runs the choice.
  openMenu(menu) {
    if (!this.root || !this.context) return;
    openOverlay({ mod: "files-editor", kind: "popup", width: 238, height: menuHeight(menuEntries(menu)), props: { menu } });
  }

  choose(id, cx) {
    const menu = props().menu, overlay = props().overlay;
    closeOverlay(overlay);
    const abs = absPath(menu.root, menu.path), name = baseName(menu.path || menu.root);
    const targetDir = menu.dir ? menu.path : dirName(menu.path);
    switch (id) {
      case "open": run(`files-editor.open:${menu.path}`); break;
      case "refresh": run("files-editor.refresh"); break;
      case "default": this.launchDefault(abs); break;
      case "reveal": this.reveal(menu, abs); break;
      case "copy-rel": this.copy(cx, menu.path, "Relative path"); break;
      case "copy-abs": this.copy(cx, abs, "Absolute path"); break;
      case "copy-name": this.copy(cx, name, "Name"); break;
      case "copy-body": this.copyBody(cx, abs, menu.on, menu.path); break;
      case "new-file":
      case "new-folder":
        openOverlay({ mod: "files-editor", kind: "dialog", width: 360, height: 196, props: { dialog: { kind: "create", folder: id === "new-folder", dir: targetDir, root: menu.root, on: menu.on } } });
        break;
      case "rename":
        openOverlay({ mod: "files-editor", kind: "dialog", width: 360, height: 196, props: { dialog: { kind: "rename", path: menu.path, root: menu.root, on: menu.on } } });
        break;
      case "duplicate": this.duplicate(menu, cx); break;
      case "trash":
        openOverlay({ mod: "files-editor", kind: "dialog", width: 380, height: 204, props: { dialog: { kind: "trash", path: menu.path, root: menu.root, on: menu.on, dir: menu.dir } } });
        break;
    }
  }

  copy(cx, text, what) {
    cx.write_to_clipboard(text);
    notify({ title: "Copied", body: `${what}: ${text.length > 100 ? `${text.slice(0, 99)}…` : text}`, timeout: 1600 });
  }

  // readTextFile stops at 1 MiB, so a larger file would copy a truncated text.
  copyBody(cx, abs, on, path) {
    cx.spawn(async (cx) => {
      const info = await statInfo(abs, on).catch(() => null);
      const text = !info || info.size > MAX_EDIT_BYTES ? null : await readTextFile(abs, { on }).catch(() => null);
      if (text === null || text.includes("\0")) {
        notify({ title: "Could not copy contents", body: `${path} is binary, too large or unavailable`, level: "error", timeout: 2600 });
        return;
      }
      cx.write_to_clipboard(text);
      notify({ title: "Copied contents", body: path, timeout: 1600 });
    });
  }

  launchDefault(abs) {
    const platform = window()?.platform;
    const windows = platform === "windows" && !settings()?.wsl; // WSL opens through the distro's xdg-open
    const [command, args] = platform === "macos" ? ["open", [abs]] : windows ? ["cmd", ["/c", "start", "", abs]] : ["xdg-open", [abs]];
    exec(command, args).then(r => { if (r.code !== 0) notify({ title: "Could not open", body: abs, level: "error", timeout: 2600 }); })
      .catch(() => notify({ title: "Could not open", body: abs, level: "error", timeout: 2600 }));
  }

  reveal(menu, abs) {
    const platform = window()?.platform;
    const windows = platform === "windows" && !settings()?.wsl;
    const [command, args] = platform === "macos"
      ? ["open", menu.dir ? [abs] : ["-R", abs]]
      : windows
        ? ["explorer", [menu.dir ? abs : `/select,${abs}`]]
        : ["xdg-open", [menu.dir ? abs : (dirName(abs) || abs)]];
    // explorer.exe exits non-zero even when it opened the folder successfully, so on
    // Windows only a failed start (exec rejecting) is reported — not the exit code.
    const trustCode = !windows;
    exec(command, args).then(r => { if (trustCode && r.code !== 0) notify({ title: "Could not open", body: abs, level: "error", timeout: 2600 }); })
      .catch(() => notify({ title: "Could not open", body: abs, level: "error", timeout: 2600 }));
  }

  duplicate(menu, cx) {
    const abs = absPath(menu.root, menu.path), name = baseName(menu.path);
    const found = /^(.*)(\.[^.]*)$/.exec(name);
    const stem = found?.[1] ? found[1] : name, ext = found?.[1] ? found[2] : "";
    const script = 'dir=$1; name=$2; stem=$3; ext=$4; n=1\nwhile :; do cand="$stem copy$([ "$n" -gt 1 ] && printf " %s" "$n")$ext"; [ -e "$dir/$cand" ] || break; n=$((n+1)); done\ncp -R "$dir/$name" "$dir/$cand" || exit 2\nprintf "%s" "$cand"';
    cx.spawn(async () => {
      if (isWinLocal(menu.on)) {
        // Same "X copy.ext" / "X copy 2.ext" naming as the sh loop, copied with fs.
        let candidate = null;
        try {
          const dir = dirName(abs);
          let n = 1;
          for (;;) {
            candidate = `${stem} copy${n > 1 ? ` ${n}` : ""}${ext}`;
            if (!(await fs.exists(under(dir, candidate)).catch(() => false))) break;
            n += 1;
          }
          await copyTree(abs, under(dir, candidate));
        } catch { notify({ title: "Could not duplicate", body: menu.path, level: "error", timeout: 2600 }); return; }
        run("files-editor.refresh");
        notify({ title: "Duplicated", body: candidate || menu.path, level: "success", timeout: 1800 });
        return;
      }
      const r = await exec("sh", ["-c", script, "fe-copy", dirName(abs), name, stem, ext], { on: menu.on }).catch(() => null);
      if (r?.code !== 0) { notify({ title: "Could not duplicate", body: menu.path, level: "error", timeout: 2600 }); return; }
      run("files-editor.refresh");
      notify({ title: "Duplicated", body: r.stdout.trim() || menu.path, level: "success", timeout: 1800 });
    });
  }

  validName(name) {
    const value = String(name ?? "").trim();
    if (!value || value === "." || value === ".." || value.includes("/") || value.includes("\\")) return null;
    return value;
  }

  submit(cx) {
    const d = props().dialog, overlay = props().overlay;
    if (!d || this.pending) return;
    if (d.kind === "trash") { this.pending = true; this.trash(d, overlay, cx); return; }
    const name = this.validName(this.text);
    if (!name) { this.error = "Use a name without slashes."; cx.notify(); return; }
    if (d.kind === "rename" && name === baseName(d.path)) { closeOverlay(overlay); return; }
    this.pending = true;
    if (d.kind === "create") this.create(d, overlay, name, cx);
    else if (d.kind === "rename") this.rename(d, overlay, name, cx);
  }

  create(d, overlay, name, cx) {
    const dir = absPath(d.root, d.dir);
    const script = 'dir=$1; name=$2; kind=$3\n[ -e "$dir/$name" ] && exit 4\nif [ "$kind" = d ]; then mkdir "$dir/$name" || exit 5; else : > "$dir/$name" || exit 5; fi';
    cx.spawn(async (cx) => {
      if (isWinLocal(d.on)) {
        try {
          if (await fs.exists(under(dir, name)).catch(() => false)) throw Object.assign(new Error(`“${name}” already exists.`), { feExists: true });
          if (d.folder) await fs.mkdir(under(dir, name));
          else await fs.writeFile(under(dir, name), "");
        } catch (err) {
          this.pending = false;
          this.error = err?.feExists ? String(err.message) : String(err?.message ?? err ?? "Could not create it");
          cx.notify(); return;
        }
      } else {
        const r = await exec("sh", ["-c", script, "fe-new", dir, name, d.folder ? "d" : "f"], { on: d.on }).catch(e => ({ code: 6, stderr: String(e) }));
        if (r.code === 4) { this.pending = false; this.error = `“${name}” already exists.`; cx.notify(); return; }
        if (r.code !== 0) { this.pending = false; this.error = (r.stderr || "Could not create it").trim(); cx.notify(); return; }
      }
      closeOverlay(overlay);
      run("files-editor.refresh");
      notify({ title: d.folder ? "Folder created" : "File created", body: name, level: "success", timeout: 1800 });
    });
  }

  rename(d, overlay, name, cx) {
    const src = absPath(d.root, d.path), dst = absPath(d.root, dirName(d.path) ? `${dirName(d.path)}/${name}` : name);
    const script = 'src=$1; dst=$2\n[ "$src" = "$dst" ] && exit 0\n[ -e "$dst" ] && exit 4\nmv "$src" "$dst" || exit 5';
    cx.spawn(async (cx) => {
      // Move-Item keeps rename atomic where possible and works for folders too — the
      // runtime fs surface has no rename API. Literals are single-quoted by
      // windowsLiteral, so spaces/apostrophes in names survive.
      const ps = `$ErrorActionPreference='Stop'; try { if ([System.IO.File]::Exists(${windowsLiteral(dst)}) -or [System.IO.Directory]::Exists(${windowsLiteral(dst)})) { exit 4 }; Move-Item -LiteralPath ${windowsLiteral(src)} -Destination ${windowsLiteral(dst)}; exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 5 }`;
      const r = isWinLocal(d.on)
        ? await exec("powershell", ["-NoProfile", "-Command", ps], { timeout: 20_000 }).catch(e => ({ code: 6, stderr: String(e) }))
        : await exec("sh", ["-c", script, "fe-rename", src, dst], { on: d.on }).catch(e => ({ code: 6, stderr: String(e) }));
      if (r.code === 4) { this.pending = false; this.error = `“${name}” already exists.`; cx.notify(); return; }
      if (r.code !== 0) { this.pending = false; this.error = (r.stderr || "Could not rename it").trim(); cx.notify(); return; }
      closeOverlay(overlay);
      run("files-editor.refresh");
      notify({ title: "Renamed", body: name, level: "success", timeout: 1800 });
    });
  }

  trash(d, overlay, cx) {
    const src = absPath(d.root, d.path);
    // Linux gets a freedesktop .trashinfo beside the move so file managers can put the
    // item back (the dialog promises that). Path is the raw absolute path — readers
    // percent-decode it, and plain paths survive untouched; only literal "%" sequences
    // in names are at risk, which is the trade for having restorability at all.
    const script = 'src=$1\ncase "$src" in ""|/) exit 2;; esac\nname=${src##*/}\ndarwin=no\nif [ "$(uname)" = Darwin ]; then dest=$HOME/.Trash; darwin=yes; else dest=$HOME/.local/share/Trash/files; fi\nmkdir -p "$dest" || exit 3\ncand=$dest/$name; n=1\nwhile [ -e "$cand" ]; do cand=$dest/$name.$n; n=$((n+1)); done\nmv "$src" "$cand" || exit 4\nif [ "$darwin" = no ]; then\n  idir=$HOME/.local/share/Trash/info\n  mkdir -p "$idir" || exit 0\n  ibase=$(basename "$cand")\n  i=$idir/$ibase.trashinfo; m=1\n  while [ -e "$i" ]; do i=$idir/$ibase.$m.trashinfo; m=$((m+1)); done\n  printf \'[Trash Info]\\nPath=%s\\nDeletionDate=%s\\n\' "$src" "$(date +%Y-%m-%dT%H:%M:%S)" > "$i" || exit 0\nfi';
    cx.spawn(async (cx) => {
      // The Recycle Bin via the VisualBasic shell helper is Windows' real "Move to
      // Trash"; OnlyErrorDialogs keeps a non-interactive exec from ever popping UI.
      const ps = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; try { if ([System.IO.Directory]::Exists(${windowsLiteral(src)})) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(${windowsLiteral(src)}, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(${windowsLiteral(src)}, 'OnlyErrorDialogs', 'SendToRecycleBin') }; exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 5 }`;
      const r = isWinLocal(d.on)
        ? await exec("powershell", ["-NoProfile", "-Command", ps], { timeout: 30_000 }).catch(e => ({ code: 6, stderr: String(e) }))
        : await exec("sh", ["-c", script, "fe-trash", src], { on: d.on }).catch(e => ({ code: 5, stderr: String(e) }));
      if (r.code !== 0) {
        this.pending = false;
        this.error = (r.stderr || "Could not move it to the Trash").trim();
        notify({ title: "Could not move to Trash", body: this.error, level: "error", timeout: 4000 });
        cx.notify();
        return;
      }
      closeOverlay(overlay);
      run("files-editor.refresh");
      notify({ title: "Moved to Trash", body: d.path, level: "success", timeout: 1800 });
    });
  }

  renderMenu(t, cx) {
    const rows = menuEntries(props().menu), pick = rows.filter(Boolean);
    const at = Math.min(this.at, pick.length - 1);
    return v_flex().id("fe-menu").w_full().min_h(0).p(5).bg(t.popover)
      .text_size(12.8).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (at + 1) % pick.length;
        else if (e.key === "up") this.at = (at + pick.length - 1) % pick.length;
        else if (e.key === "enter") { this.choose(pick[at].id, cx); return; }
        else if (e.key === "escape") { closeOverlay(props().overlay); return; }
        else return;
        cx.notify();
      })
      .children(rows.map(row => row
        ? h_flex().id(`fe-menu-${row.id}`).h(28).flex_none().px(8).gap(9).rounded(6).items_center()
          .when(row === pick[at], el => el.bg(t.selected))
          .hover(s => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(row.id, cx))
          .child(svg(icon(row.icon)).size(13).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().child(row.label))
        : div().mx(7).my(4).h(1).bg(t.border)));
  }

  renderDialog(t, cx) {
    const d = props().dialog, overlay = props().overlay;
    const caption = d.kind === "create"
      ? `in ${d.dir ? baseName(d.dir) : baseName(d.root)}`
      : d.kind === "rename" ? `in ${dirName(d.path) ? baseName(dirName(d.path)) : baseName(d.root)}` : "";
    const button = (id, text, primary, danger, action) => h_flex().id(id).h(30).px(13).items_center().rounded(8).border_1().cursor_pointer()
      .border_color(danger ? t.blocked : primary ? t.solid : t.input)
      .bg(danger ? t.raised : primary ? t.solid : t.raised)
      .text_color(danger ? t.blocked : primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).font_medium().hover(s => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("fe-dialog").size_full().min_h(0).p(16).gap(8).bg(t.popover)
      .text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); }
        else if (e.key === "enter" && d.kind !== "trash") { this.submit(cx); cx.stop_propagation(); }
      })
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(14.5).font_semibold().child(d.kind === "create" ? (d.folder ? "New Folder" : "New File") : d.kind === "rename" ? "Rename" : "Move to Trash?"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(d.kind !== "trash", el => el
        .child(div().text_size(11.5).text_color(t.dim).child(caption))
        .child(Input.new(this.input).h(34).px(10).rounded(9).border_1()
          .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
        .child(div().h(14).text_size(11).text_color(t.blocked).child(this.error ?? "")))
      .when(d.kind === "trash", el => el
        .child(v_flex().flex_1().min_h(0).gap(8)
          .child(div().text_size(12.5).text_color(t.foreground).child(d.path))
          .child(div().text_size(12).line_height("18px").text_color(t.muted).child("It goes to the Trash, so you can put it back. Folders go with everything inside them.")))
        .child(div().h(14).text_size(11).text_color(t.blocked).child(this.error ?? "")))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("fe-cancel", "Cancel", false, false, () => closeOverlay(overlay)))
        .child(button("fe-ok", d.kind === "trash" ? "Move to Trash" : d.kind === "create" ? "Create" : "Rename", d.kind !== "trash", d.kind === "trash", (_e, cx) => this.submit(cx))));
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`fe-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu({ root: this.root, on: this.on, path, dir: entry.dir }); })
        .child(entry.dir ? svg(`mods/files-editor/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-editor/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    const p = props();
    if (p?.menu) return this.renderMenu(theme(), cx);
    if (p?.dialog) return this.renderDialog(theme(), cx);
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    // Contain-fit the image inside the pane, never upscaled. on_size_change reports
    // window pixels (AGENTS.md), so divide by zoom to compare against the logical px
    // the image is laid out in — otherwise a zoomed window overflows the pane.
    const zoom = Math.max(0.5, settings()?.zoom ?? 1);
    const box = this.box ? { width: this.box.width / zoom, height: this.box.height / zoom } : { width: 340, height: 480 };
    const maxW = Math.max(60, box.width - 28), maxH = Math.max(60, box.height - 52);
    const scale = this.img ? Math.min(maxW / this.img.w, maxH / this.img.h, 1) : 1;
    const fitW = Math.max(1, Math.round((this.img?.w ?? 1) * scale));
    const fitH = Math.max(1, Math.round((this.img?.h ?? 1) * scale));

    const statusText = this.status ? this.status.text : (this.file ?? this.root?.split(/[\\/]/).pop() ?? "");
    const statusColor = this.status ? (this.status.level === "error" ? t.blocked : t.done) : t.dim;

    const backBtn = div().id("fe-back").w(20).cursor_pointer().text_color(t.muted)
      .on_click((_e, cx) => { this.show(null); cx.notify(); })
      .child("←");

    const saveCtl = h_flex().gap(6).items_center()
      .when(this.dirty, el => el.child(div().w(7).h(7).rounded_full().bg(t.accent).flex_none()))
      .child(div().id("fe-save").h(24).px(10).rounded(6).cursor_pointer()
        .when(this.dirty, el => el.bg(t.solid))
        .hover(s => (this.dirty ? s : s.bg(t.hover)))
        .text_color(this.dirty ? t.solid_foreground : t.muted)
        .on_click((_e, cx) => this.save(cx))
        .child(div().text_size(12).font_medium().child("Save")));

    const header = h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
      .when(bare, el => el.text_size(12.5))
      .when(!bare, el => el.border_b(1).border_color(t.border))
      .when(Boolean(this.file), el => el.child(backBtn))
      .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(statusColor).child(statusText))
      .when(Boolean(this.file) && !this.readonly, el => el.child(saveCtl));

    const treeBody = v_flex().id("fe-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu({ root: this.root, on: this.on, path: "", dir: true }); })
      .children(this.rows("", 0, [], t))
      .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
      .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")));

    let fileBody;
    if (this.img) {
      fileBody = v_flex().id("fe-image").flex_1().min_h(0).items_center().justify_center().gap(6).overflow_hidden()
        .on_size_change((size, cx) => { if (!this.box || this.box.width !== size.width || this.box.height !== size.height) { this.box = size; cx.notify(); } })
        .child(image(this.img.rel).w(fitW).h(fitH))
        .child(div().text_size(11).text_color(t.dim).child(`${this.img.w}×${this.img.h} · ${fmtBytes(this.img.bytes)}`));
    } else if (this.code) {
      fileBody = Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    } else {
      fileBody = div().p(12).text_color(t.dim).child(this.fileError || "Loading file…");
    }

    const rootEl = v_flex().id("files-editor").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(header);
    if (!this.file) rootEl.child(treeBody);
    else rootEl.child(fileBody);
    return rootEl;
  }

  async close() {
    try { this.code?.release(); } catch { }
    try { this.input?.release(); } catch { }
  }
}
