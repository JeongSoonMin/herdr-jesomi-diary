// A file browser for the focused pane's folder with editable text previews,
// image previews and git status marks. Save: the header button or cmd-s
// ("files-editor.save" in keys.json). Open from a command: "open:<rel-path>".
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, props, appHome, notify, checking, nextCommand } from "herdr";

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

async function directory(path, on) {
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "fe-dir", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

// mtime and size in one call, BSD stat first then GNU. Null when unreadable.
async function statInfo(path, on) {
  const r = await exec("sh", ["-c", 'stat -f "%m %z" "$1" 2>/dev/null || stat -c "%Y %s" "$1" 2>/dev/null', "fe-stat", path], { on });
  if (r.code !== 0) return null;
  const parts = r.stdout.trim().split(/\s+/);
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

export default class FilesEditor extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.box = null; // the image pane's measured size
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    if (checking()) return;
    this.pruneCache();
    // Keys: "files-editor.save" / "files-editor.open:<rel-path>" in keys.json.
    cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "save") this.save(cx); else if (typeof c === "string" && c.startsWith("open:")) this.openCommand(c.slice(5), cx); cx.notify(); } });
  }

  // Keep the image cache small: newest 100 entries, oldest removed.
  async pruneCache() {
    try { await exec("sh", ["-c", 'cd "$1" 2>/dev/null && ls -1t | tail -n +101 | while read -r f; do rm -f -- "$f"; done', "fe-prune", `${appHome()}/${CACHE_DIR}`]); } catch { }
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
          await this.loadFolder(path, context);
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
    if (!path || !this.context || path.startsWith("/") || path.split("/").includes("..")) return;
    let parent = "";
    for (const part of path.split("/").slice(0, -1)) { parent = parent ? `${parent}/${part}` : part; this.folders.add(parent); }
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
    const info = await statInfo(abs).catch(() => null);
    if (!info || !Number.isFinite(info.size)) { this.fileError = "This file is no longer available"; return; }
    let w = 0, h = 0;
    if (ext === "svg") {
      const text = await readTextFile(abs).catch(() => null);
      const dims = svgDims(text ?? "");
      w = dims.w; h = dims.h;
    } else {
      // sips doubles as the format gate: anything macOS can decode has dimensions.
      const r = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", abs]).catch(() => null);
      const pw = /pixelWidth:\s*(\d+)/.exec(r?.stdout ?? ""), ph = /pixelHeight:\s*(\d+)/.exec(r?.stdout ?? "");
      if (!pw || !ph) { this.fileError = `Cannot preview ${ext.toUpperCase()} images on this system`; return; }
      w = Number(pw[1]); h = Number(ph[1]);
    }
    // image() resolves against the app folder, so cache a copy there, keyed by path+mtime+size.
    const name = `${hash(`${abs}|${info.mtime}|${info.size}`)}.${ext === "jpeg" ? "jpg" : ext}`;
    await exec("mkdir", ["-p", `${appHome()}/${CACHE_DIR}`]);
    await exec("cp", [abs, `${appHome()}/${CACHE_DIR}/${name}`]);
    if (this.file !== path || !this.current(context)) return;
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
    this.readonly = large;
    const t = theme();
    this.original = text;
    this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: large, value, syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
    if (!large) this.code.on("change", (_e, cx) => { this.dirty = true; this.status = null; cx.notify(); });
  }

  save(cx) {
    if (!this.code || !this.file || this.readonly) return;
    const text = this.code.value(), abs = under(this.root, this.file), file = this.file, expected = this.original;
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(abs, text, expected); // rejects when the file changed on disk since it was opened
        if (this.file !== file) return;
        this.original = text; this.dirty = false;
        this.status = { level: "ok", text: "Saved" };
      } catch {
        if (this.file !== file) return;
        this.status = { level: "error", text: "Save failed — changed on disk" };
        notify({ title: "Could not save", body: `${file} changed on disk since it was opened. Reopen the file to reload it, then save again.`, level: "error" });
      } finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`fe-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .child(entry.dir ? svg(`mods/files-editor/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-editor/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    // Contain-fit the image inside the pane, never upscaled.
    const box = this.box ?? { width: 340, height: 480 };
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
  }
}
