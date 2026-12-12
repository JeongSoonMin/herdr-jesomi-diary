// Jesomi Tree — the sidebar's Spaces list as a tree: every space opens onto its
// tabs, and every tab onto its panes (splits). Click a row to go there, click the
// chevron to fold a space. Fold state persists per space; by default only the
// active space is open and selecting one unfolds it — the header's auto-expand
// switch turns that off, leaving everything folded until opened by hand. Right-click a space or tab for its usual menu. In rail
// mode (< 160px) it falls back to plain space marks, like the shipped list.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, layout, checking, shared, setShared, layoutOptions } from "herdr";

const SIDEBAR_ID = "sidebar";
const DEFAULT_SIDEBAR_WIDTH = 268;
const EXPANDED_THRESHOLD = 160; // below this the sidebar is a rail: marks only
const RAIL_CELL = 32;
const EXPANDED_KEY="jesomi...nded";
// Auto-expand preference: selecting a space opens its tree unless switched off.
const AUTO_PREF = "jesomi-tree.auto-open";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const base = (path) => path.replace(/\/+$/, "").split("/").pop();

// Space marks: the same palette and color store as the shipped spaces list, so
// colors stay consistent when switching between the two.
const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
const DEFAULT_COLOR = PALETTE[0][0];
// Theme colors can be too pale under a letter, so color names map to one strong
// color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// A space speaks up only when something in it needs you.
const glyph = (status) => status === "blocked" || status === "done" ? "●" : "·";

export default class JesomiTree extends View {
  init(_props, _cx) {
    this.scroll = ScrollHandle.new();
    try {
      const saved = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "{}");
      this.expanded = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { this.expanded = {}; }
    // Auto-expand stays on unless switched off; stored like fold state.
    try { this.autoOpen = localStorage.getItem(AUTO_PREF) !== "0"; } catch { this.autoOpen = true; }
  }

  save() {
    if (checking()) return;
    try { localStorage.setItem(EXPANDED_KEY, JSON.stringify(this.expanded)); } catch {}
  }

  setAutoOpen(on, cx) {
    this.autoOpen = Boolean(on);
    if (!checking()) { try { localStorage.setItem(AUTO_PREF, this.autoOpen ? "1" : "0"); } catch {} }
    cx.notify();
  }

  // Open unless folded by hand; a space nobody touched follows the active one —
  // but only while auto-expand is on. With it off, nothing opens until unfolded.
  isOpen(s) {
    if (!this.autoOpen) return Boolean(this.expanded[s.id]);
    return this.expanded[s.id] ?? Boolean(s.active);
  }

  toggle(s, cx) {
    this.expanded[s.id] = !this.isOpen(s);
    this.save();
    cx.notify();
  }

  spaceMenu(s) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: s.id } });
  }

  // The shipped list's color assignment, kept so both lists agree on a space's hue.
  ensureColors(sp) {
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    return colors;
  }

  mark(s, t, color) {
    const letters = layoutOptions().space_marks === "letter";
    if (letters) return letterMark(s.name, STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color), 18, 10.5);
    const emoji = EMOJI.exec(s.name)?.[0];
    return h_flex().w(15).flex_none().items_center().justify_center()
      .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(colorFill(t, color)));
  }

  spaceRow(s, t, color) {
    const open = this.isOpen(s);
    const on = Boolean(s.active);
    return h_flex()
      .id(`tree-space-${s.id}`)
      .h(30).flex_none().px(6).gap(5).items_center().rounded(7)
      .when(on, el => el.bg(t.selected))
      .when(!on, el => el.hover(st => st.bg(t.hover)))
      .cursor_pointer()
      .tooltip(s.name)
      .on_mouse_down("left", (_e, cx) => {
        run("space.select", { id: s.id });
        if (this.autoOpen && !open) this.toggle(s, cx);
        else cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaceMenu(s); })
      .child(h_flex().id(`tree-fold-${s.id}`).size(16).flex_none().items_center().justify_center().rounded(4)
        .text_color(t.dim).hover(st => st.bg(t.hover).text_color(t.foreground))
        .tooltip(open ? "Fold space" : "Unfold space")
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.toggle(s, cx); })
        .child(svg(open ? "mods/workspace-chrome/chevron-down.svg" : "mods/workspace-chrome/chevron-right.svg").size(11)))
      .child(this.mark(s, t, color))
      .child(div().min_w(0).truncate().text_size(13).text_color(on ? t.foreground : t.muted).child(s.name))
      .when(s.status === "blocked" || s.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[s.status])));
  }

  // Rail mode: the same mark cell as the shipped list, no tree.
  railCell(s, t, color) {
    const letters = layoutOptions().space_marks === "letter";
    return h_flex()
      .id(`tree-space-${s.id}`)
      .relative().w(RAIL_CELL).h(26).rounded(6).justify_center().items_center()
      .when(s.active, el => el.bg(t.selected))
      .when(!s.active, el => el.hover(st => st.bg(t.hover)))
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaceMenu(s); })
      .tooltip(s.name)
      .child(letters ? letterMark(s.name, STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color), 18, 10.5)
        : div().size(12).rounded(4).bg(colorFill(t, color)).opacity(s.active ? 1 : 0.75))
      .child(div().absolute().right(2).text_size(10).text_color(t[s.status] ?? t.unknown).child(glyph(s.status)));
  }

  tabRow(tab, s, ps, t) {
    const lead = ps.find(p => p.tab === tab.id && p.program?.agent) ?? ps.find(p => p.tab === tab.id);
    const prog = lead?.program;
    const name = tab.named ? tab.name : prog?.name ?? "Terminal";
    const on = Boolean(tab.active) && Boolean(s.active);
    return h_flex()
      .id(`tree-tab-${tab.id}`)
      .h(26).flex_none().pl(26).pr(8).gap(6).items_center().rounded(7)
      .when(on, el => el.bg(t.selected))
      .when(!on, el => el.hover(st => st.bg(t.hover)))
      .cursor_pointer()
      .text_color(on ? t.foreground : t.muted)
      .tooltip(name)
      .on_mouse_down("left", (e, cx) => {
        if (!s.active) run("space.select", { id: s.id });
        if (!tab.active) run("tab.select", { id: tab.id });
        if (e.click_count === 2) run("tab.rename", { id: tab.id });
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: s.id } } });
      })
      .when(Boolean(prog?.icon), el => el.child(div().flex_none().opacity(on ? 1 : 0.7)
        .child(prog.tint ? svg(prog.icon).size(13).text_color(t.muted) : image(prog.icon).size(13))))
      .child(div().min_w(0).truncate().text_size(12.5).child(name))
      .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])));
  }

  paneRow(p, s, tab, t) {
    const prog = p.program;
    const folder = p.cwd ? base(p.cwd) : "";
    const label = p.name || folder || prog?.name || "Terminal";
    const suffix = !p.name && folder && prog?.name && prog.name !== folder ? prog.name : "";
    const focused = Boolean(p.focused);
    return h_flex()
      .id(`tree-pane-${p.pane}`)
      .h(24).flex_none().pl(44).pr(8).gap(5).items_center().rounded(7)
      .hover(st => st.bg(t.hover))
      .cursor_pointer()
      .tooltip(p.name || p.title || label)
      .on_mouse_down("left", (_e, cx) => {
        if (!s.active) run("space.select", { id: s.id });
        if (!tab.active) run("tab.select", { id: tab.id });
        run("pane.focus", { pane: p.pane });
        cx.notify();
      })
      .when(Boolean(prog?.icon), el => el.child(div().flex_none().opacity(focused ? 1 : 0.65)
        .child(prog.tint ? svg(prog.icon).size(12).text_color(t.dim) : image(prog.icon).size(12))))
      .child(div().min_w(0).truncate().text_size(12).text_color(focused ? t.foreground : t.muted).child(label))
      .when(Boolean(suffix), el => el.child(div().flex_none().max_w(64).truncate().text_size(10.5).text_color(t.dim).child(suffix)))
      .when(p.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(p.status === "blocked" || p.status === "done", el => el.child(div().size(5).rounded_full().flex_none().bg(t[p.status])))
      .when(Boolean(p.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(11).flex_none().text_color(t.accent)));
  }

  render() {
    const t = theme();
    const root = layout();
    const node = findNode(root, SIDEBAR_ID);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !(typeof width === "number" && width >= EXPANDED_THRESHOLD);

    const sp = spaces();
    const ps = panes(); // read once: each read copies every pane
    const colors = this.ensureColors(sp);
    const byTab = new Map();
    for (const p of ps) {
      if (!byTab.has(p.tab)) byTab.set(p.tab, []);
      byTab.get(p.tab).push(p);
    }

    const rows = [];
    let activeAt = -1;
    for (const s of sp) {
      if (s.active) activeAt = rows.length;
      rows.push(narrow ? this.railCell(s, t, colors[s.id]) : this.spaceRow(s, t, colors[s.id]));
      if (!narrow && this.isOpen(s)) {
        for (const tab of s.tabs ?? []) {
          rows.push(this.tabRow(tab, s, ps, t));
          for (const p of byTab.get(tab.id) ?? []) rows.push(this.paneRow(p, s, tab, t));
        }
      }
    }

    // Keep the active space in view when it changes or the list resizes.
    if (activeAt !== this.revealedAt) {
      this.revealedAt = activeAt;
      if (activeAt >= 0) this.scroll.scroll_to_item(activeAt);
    }

    const plus = h_flex().id("tree-new-space").size(24).flex_none().items_center().justify_center().rounded(6)
      .text_color(t.dim).hover(st => st.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip("New space")
      .on_click(() => run("space.new"))
      .child(svg("mods/workspace-chrome/plus.svg").size(13));

    // Checkbox-style switch for selection-driven unfolding; rail mode shows no
    // tree at all, so the switch only lives in the expanded header.
    const autoBtn = h_flex().id("tree-auto-expand").size(24).flex_none().items_center().justify_center().rounded(6)
      .text_color(this.autoOpen ? t.accent : t.dim)
      .hover(st => st.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip(this.autoOpen ? "Auto-expand on — click to turn off" : "Auto-expand off — click to turn on")
      .on_click((_e, cx) => this.setAutoOpen(!this.autoOpen, cx))
      .child(svg(this.autoOpen ? "mods/workspace-chrome/check.svg" : "mods/workspace-chrome/square.svg").size(13));

    const header = narrow
      ? h_flex().h(34).flex_none().items_center().justify_center().child(plus)
      : h_flex().h(30).flex_none().px(8).items_center().justify_between()
        .text_size(11.5).font_medium().text_color(t.dim)
        .child("Spaces").child(h_flex().gap(2).items_center().child(autoBtn).child(plus));

    return v_flex().size_full().min_h(0).text_size(13)
      .child(header)
      .child(v_flex().id("tree-spaces").flex_1().min_h(0).px(narrow ? 0 : 6)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.revealedAt >= 0) {
            this.scroll.scroll_to_item(this.revealedAt);
            cx.notify();
          }
        })
        .children(rows));
  }
}