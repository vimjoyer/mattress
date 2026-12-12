import { createSignal, onCleanup } from "solid-js";
import { closeTransients } from "./nav";
import "./panes.css";

type Options = { key: string; fallback: number; min: number; max: number; share: number };

const [viewport, setViewport] = createSignal(innerWidth);
addEventListener("resize", () => setViewport(innerWidth));

const phoneQuery = matchMedia("(max-width: 767px), (max-height: 500px) and (pointer: coarse)");
const [phone, setPhone] = createSignal(phoneQuery.matches);
phoneQuery.addEventListener("change", () => {
  closeTransients();
  setPhone(phoneQuery.matches);
});

export { phone };

const band = (overshoot: number) => (1 - 1 / ((overshoot * 0.55) / 80 + 1)) * 80;

function createPane(options: Options) {
  const stored = Number(localStorage.getItem(options.key));
  const [raw, setRaw] = createSignal(stored > 0 ? stored : options.fallback);
  const [dragging, setDragging] = createSignal(false);
  const [settling, setSettling] = createSignal(false);
  const [collapsing, setCollapsing] = createSignal(false);
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const max = () => Math.max(options.min, Math.min(options.max, viewport() * options.share));
  const clamp = (value: number) => Math.min(max(), Math.max(options.min, value));
  const rubber = (value: number) =>
    value < options.min ? options.min - band(options.min - value) : value > max() ? max() + band(value - max()) : value;

  const width = () => (dragging() ? rubber(raw()) : clamp(raw()));

  const settle = (value: number) => {
    clearTimeout(settleTimer);
    setSettling(true);
    settleTimer = setTimeout(() => setSettling(false), 240);
    setRaw(clamp(value));
    localStorage.setItem(options.key, String(Math.round(clamp(value))));
  };

  return {
    min: options.min,
    max,
    width,
    raw,
    setRaw,
    dragging,
    setDragging,
    settling,
    collapsing,
    setCollapsing,
    settle,
    reset: () => settle(options.fallback),
  };
}

type Pane = ReturnType<typeof createPane>;

export const sidebarPane = createPane({ key: "mattress.sidebarWidth", fallback: 264, min: 248, max: 400, share: 0.3 });

const collapsedKey = "mattress.sidebarCollapsed";
const [collapsed, setCollapsed] = createSignal(localStorage.getItem(collapsedKey) === "true");
export const sidebarCollapsed = () => !phone() && collapsed();

export function collapseSidebar(value: boolean) {
  setCollapsed(value);
  localStorage.setItem(collapsedKey, String(value));
}

export const membersPane = createPane({ key: "mattress.membersWidth", fallback: 240, min: 208, max: 360, share: 0.25 });

const collapseDistance = 96;

export function PaneHandle(props: { pane: Pane; side: "start" | "end"; label: string; onCollapse?: () => void }) {
  const direction = () => (props.side === "end" ? 1 : -1);
  let frame = 0;

  const onPointerDown = (start: PointerEvent) => {
    if (start.button !== 0) return;
    start.preventDefault();
    const handle = start.currentTarget as HTMLElement;
    const from = props.pane.width();
    let x = start.clientX;
    handle.setPointerCapture(start.pointerId);
    props.pane.setDragging(true);
    document.documentElement.classList.add("resizing");

    const update = () => {
      frame = 0;
      const next = from + (x - start.clientX) * direction();
      props.pane.setRaw(next);
      props.pane.setCollapsing(!!props.onCollapse && next < props.pane.min - collapseDistance);
    };

    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      frame ||= requestAnimationFrame(update);
    };

    const onUp = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.documentElement.classList.remove("resizing");
      const collapse = props.pane.collapsing();
      props.pane.setDragging(false);
      props.pane.setCollapsing(false);
      if (collapse) {
        props.pane.setRaw(from);
        props.onCollapse?.();
      } else {
        props.pane.settle(props.pane.raw());
      }
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 64 : 16;
    const width = props.pane.width();
    const next =
      event.key === "ArrowRight"
        ? width + step * direction()
        : event.key === "ArrowLeft"
          ? width - step * direction()
          : event.key === "Home"
            ? props.pane.min
            : event.key === "End"
              ? props.pane.max()
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    props.pane.settle(next);
  };

  onCleanup(() => {
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove("resizing");
  });

  return (
    <div
      class={`pane-handle ${props.side}`}
      classList={{ active: props.pane.dragging(), collapsing: props.pane.collapsing() }}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuemin={props.pane.min}
      aria-valuemax={Math.round(props.pane.max())}
      aria-valuenow={Math.round(props.pane.width())}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDblClick={() => props.pane.reset()}
      onKeyDown={onKeyDown}
    />
  );
}
