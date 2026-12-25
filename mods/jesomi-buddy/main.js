import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { agents, checking, closeOverlay, layout, openOverlay, props, run, setShared, shared, theme } from "herdr";

const SIDEBAR_ID = "sidebar";
const DEFAULT_SIDEBAR_WIDTH = 268;
const EXPANDED_THRESHOLD = 160;
const NAME_KEY = "jesomi.name";
const DEFAULT_NAME = "Jesomi";

const COZY_IDLE_LINES = [
  "Cozy nap time 💤",
  "Wagging tail 🐾",
  "Ready whenever ✨",
];

const DIARY_IDLE_LINES = [
  "Ready to help 🎀",
  "You've got this! 🐾",
  "Snack break soon? ✨",
];

const WINTER_IDLE_LINES = [
  "Watching the snow ❄️",
  "Cozy by the window ⛄",
  "Warm cocoa break? ☕",
];

function buddyName() {
  const v = shared(NAME_KEY);
  return typeof v === "string" && v.trim() ? v.trim() : DEFAULT_NAME;
}

function withAlpha(hex, alpha) {
  if (typeof hex !== "string" || !hex.startsWith("#")) return hex;
  if (hex.length === 9) return hex.slice(0, 7) + alpha;
  if (hex.length === 7) return hex + alpha;
  return hex;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export default class JesomiBuddy extends View {
  init(_props, cx) {
    this.pet = 0;
    this.hovered = false;
    this.frame = 0;
    this.frameCount = 1;
    this.clickIndex = 0;
    this.queueKey = "";
    const p = props();
    if (!p?.rename && !p?.overlay && !checking()) {
      // Advance the frame only while the current mood actually animates;
      // render() records how many frames it has in this.frameCount.
      cx.timer.every(450, cx => {
        if (this.frameCount > 1) { this.frame++; cx.notify(); }
      });
    }
    if (p?.rename || p?.overlay) {
      this.text = buddyName();
      this.input = InputState.new({ value: this.text, placeholder: DEFAULT_NAME });
      if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
      this.input.on("change", (_e, cx) => {
        this.text = this.input.value();
        cx.notify();
      });
      this.input.on("submit", () => this.saveName());
      this.inputFocused = true;
      this.input.on("focus", (_e, cx) => {
        this.inputFocused = true;
        cx.notify();
      });
      this.input.on("blur", (_e, cx) => {
        this.inputFocused = false;
        cx.notify();
      });
      this.handle = cx.focus_handle();
      if (!checking()) {
        this.input.focus();
        cx.timer.after(200, () => this.input?.focus());
      }
    }
  }

  close() {
    if (this.input) {
      this.input.release();
      this.input = null;
    }
  }

  saveName() {
    const trimmed = (this.text ?? "").trim();
    setShared(NAME_KEY, trimmed && trimmed !== DEFAULT_NAME ? trimmed : null);
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  openRename() {
    openOverlay({
      mod: "jesomi-buddy",
      kind: "dialog",
      width: 320,
      height: 184,
      props: { rename: true },
    });
  }

  mood(t, variant) {
    const list = agents();
    const blocked = list.filter((a) => a.status === "blocked");
    if (blocked.length > 0) {
      return {
        frames: ["mods/jesomi-buddy/art/confused.png", "mods/jesomi-buddy/art/confused-2.png"],
        status: "Needs your help!",
        sub: `${blocked.length} needs you`,
        color: t.blocked,
        target: blocked[0].address,
        pulse: true,
      };
    }

    const done = list.filter((a) => a.status === "done");
    if (done.length > 0) {
      return {
        frames: ["mods/jesomi-buddy/art/wave.png", "mods/jesomi-buddy/art/wave-2.png"],
        status: "All done! ✨",
        sub: `${done.length} done`,
        color: t.done,
        target: done[0].address,
        pulse: false,
      };
    }

    const working = list.filter((a) => a.status === "working");
    if (working.length > 0) {
      return {
        frames: ["mods/jesomi-buddy/art/walk.png", "mods/jesomi-buddy/art/walk-2.png"],
        status: "Casting code magic... ✨",
        sub: `${working.length} working`,
        color: t.working,
        target: working[0].address,
        pulse: true,
      };
    }

    const lines = variant === "winter" ? WINTER_IDLE_LINES
      : variant === "diary" ? DIARY_IDLE_LINES
        : COZY_IDLE_LINES;
    const sprite = variant === "winter"
      ? "mods/jesomi-buddy/art/muffler.png"
      : variant === "diary"
        ? "mods/jesomi-buddy/art/bowtie.png"
        : "mods/jesomi-buddy/art/sleep.png";

    return {
      frames: [sprite],
      status: lines[this.pet % lines.length],
      sub: list.length > 0 ? `${list.length} idle` : (variant === "winter" ? "snow standby" : "cozy standby"),
      color: t.accent,
      target: null,
      pulse: false,
    };
  }

  // Agents in click order: the top-priority group first (blocked, then done,
  // then working), so repeated clicks walk every agent instead of always
  // landing on the first one of the top group. Resets when the queue changes.
  focusQueue() {
    const queue = ["blocked", "done", "working"]
      .flatMap((status) => agents().filter((a) => a.status === status).map((a) => a.address));
    const key = queue.join(",");
    if (key !== this.queueKey) { this.queueKey = key; this.clickIndex = 0; }
    return queue;
  }

  renderRenameDialog(t) {
    const p = props() ?? {};
    const button = (id, text, primary, action) => h_flex()
      .id(id)
      .h(30)
      .px(13)
      .items_center()
      .rounded(8)
      .border_1()
      .border_color(primary ? t.solid : t.input)
      .bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5)
      .font_medium()
      .cursor_pointer()
      .hover((s) => s.opacity(0.88))
      .on_click(action)
      .child(text);

    return v_flex()
      .id("jesomi-rename")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (p.overlay) closeOverlay(p.overlay);
          cx.stop_propagation();
        }
      })
      .size_full()
      .min_h(0)
      .p(16)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(14.5).font_semibold().child("Rename companion"))
          .child(div().text_size(11).text_color(t.dim).child("Esc"))
      )
      .child(div().pt(12).pb(6).text_size(11.5).text_color(t.dim).child("Name"))
      .child(
        Input.new(this.input)
          .h(34)
          .px(10)
          .rounded(9)
          .border_1()
          .border_color(this.inputFocused ? t.accent : t.input)
          .bg(t.background)
          .text_size(12.8)
          .text_color(t.foreground)
      )
      .child(div().pt(6).text_size(11).text_color(t.dim).child("Leave empty to reset to Jesomi."))
      .child(
        h_flex()
          .pt(14)
          .gap(8)
          .justify_end()
          .child(button("jb-cancel", "Cancel", false, () => { if (p.overlay) closeOverlay(p.overlay); }))
          .child(button("jb-save", "Save", true, () => this.saveName()))
      );
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    if (p.rename || p.overlay) {
      return this.renderRenameDialog(t);
    }

    const variant = p.variant ?? "cozy";
    const bare = Boolean(p.bare);
    const sidebar = findNode(layout(), SIDEBAR_ID);
    const width = sidebar?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = width < EXPANDED_THRESHOLD;
    const m = this.mood(t, variant);
    this.frameCount = m.frames.length;
    const sprite = m.frames[this.frame % m.frames.length];
    const queue = this.focusQueue();
    if (queue.length > 1) m.sub = `${m.sub} · ${this.clickIndex % queue.length + 1}/${queue.length}`;
    const name = buddyName();
    const tintBg = withAlpha(t.accent, "22");

    const onClick = (_e, cx) => {
      const queue = this.focusQueue();
      if (queue.length > 0) {
        run("agent.focus", { terminal: queue[this.clickIndex % queue.length] });
        this.clickIndex = (this.clickIndex + 1) % queue.length;
      } else {
        this.pet = (this.pet + 1) % 3;
        cx.notify();
      }
    };

    const onRightClick = (_e, cx) => {
      cx.stop_propagation();
      this.openRename();
    };

    if (narrow) {
      return h_flex()
        .id("jesomi-rail")
        .size_full()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .tooltip(`${name} · ${m.status} (Right-click to rename)`)
        .on_click(onClick)
        .on_mouse_down("right", onRightClick)
        .child(
          div()
            .relative()
            .size(26)
            .rounded(8)
            .bg(tintBg)
            .flex()
            .items_center()
            .justify_center()
            .child(image(sprite).size(22))
            .child(
              div()
                .absolute()
                .right(0)
                .bottom(0)
                .size(6)
                .rounded_full()
                .bg(m.color)
                .border(1)
                .border_color(t.surface)
            )
        );
    }

    const dot = div()
      .size(6)
      .flex_none()
      .rounded_full()
      .bg(m.color)
      .when(m.pulse, (el) => el.loop("opacity", { from: 0.4, to: 1, period: 1200 }));

    if (p.strip) {
      return h_flex()
        .id("jesomi-hearth")
        .size_full()
        .items_center()
        .justify_center()
        .gap(9)
        .px(14)
        .cursor_pointer()
        .tooltip(m.target ? "Click to focus agent · Right-click to rename" : `Click to pet ${name} · Right-click to rename`)
        .on_click(onClick)
        .on_mouse_down("right", onRightClick)
        .child(
          div()
            .size(38)
            .flex_none()
            .rounded_full()
            .bg(tintBg)
            .flex()
            .items_center()
            .justify_center()
            .child(image(sprite).size(30))
        )
        .child(div().flex_none().text_size(12).font_semibold().text_color(t.foreground).child(name))
        .child(dot)
        .child(div().min_w(0).truncate().text_size(11.5).text_color(m.color).child(m.status));
    }

    const row = h_flex()
      .id("jesomi-card")
      .size_full()
      .px(8)
      .py(5)
      .gap(9)
      .items_center()
      .rounded(10)
      .when(!bare, (el) => el.bg(t.surface).border(1).border_color(t.border))
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip(m.target ? "Click to focus agent · Right-click to rename" : `Click to pet ${name} · Right-click to rename`)
      .on_hover((hovered, cx) => {
        this.hovered = hovered;
        cx.notify();
      })
      .on_click(onClick)
      .on_mouse_down("right", onRightClick)
      .child(
        div()
          .size(36)
          .flex_none()
          .rounded_full()
          .bg(tintBg)
          .flex()
          .items_center()
          .justify_center()
          .child(image(sprite).size(32))
      )
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .gap(4)
              .child(
                h_flex()
                  .flex_1()
                  .min_w(0)
                  .items_center()
                  .gap(4)
                  .child(div().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(name))
                  .when(this.hovered, (el) =>
                    el.child(
                      h_flex()
                        .id("jesomi-rename-btn")
                        .size(16)
                        .flex_none()
                        .items_center()
                        .justify_center()
                        .rounded(4)
                        .text_color(t.dim)
                        .hover((s) => s.bg(t.selected).text_color(t.foreground))
                        .tooltip("Rename companion")
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          this.openRename();
                        })
                        .child(svg("mods/jesomi-buddy/art/square-pen.svg").size(11))
                    )
                  )
              )
              .child(
                h_flex()
                  .flex_none()
                  .items_center()
                  .gap(4)
                  .child(dot)
                  .child(div().text_size(10).text_color(t.dim).child(m.sub))
              )
          )
          .child(div().truncate().text_size(11).text_color(m.color).child(m.status))
      );

    if (bare) return row;
    return div().size_full().px(8).py(4).child(row);
  }
}
