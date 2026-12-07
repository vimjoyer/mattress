import { goToRoom, layered } from "./nav";
import { reduceMotion } from "./settings";

export const edge = 40;

type Track = {
  element: HTMLElement;
  shade?: HTMLElement;
  hidden: number;
  shown: number;
  done: (shown: boolean) => void;
};

const offset = (x: number) => `translateX(${x}px)`;

const progress = (track: Track, x: number) => (x - track.hidden) / (track.shown - track.hidden);

const paint = (track: Track, x: number) => {
  track.element.style.transform = offset(x);
  if (track.shade) track.shade.style.opacity = String(progress(track, x));
};

const hold = (track: Track) => {
  for (const element of [track.element, track.shade]) {
    element?.style.setProperty("animation", "none");
    element?.style.setProperty("transition", "none");
  }
};

const release = (track: Track) => {
  for (const element of [track.element, track.shade]) if (element) element.style.cssText = "animation: none";
};

let settling = false;

export function slide(track: Track, from: number, shown: boolean) {
  const to = shown ? track.shown : track.hidden;
  const finish = () => {
    settling = false;
    track.element.removeEventListener("transitionend", end);
    if (!shown) track.done(false);
    release(track);
  };
  const end = (event: TransitionEvent) => event.target === track.element && finish();
  settling = true;
  for (const element of [track.element, track.shade]) element?.style.removeProperty("transition");
  paint(track, to);
  if (shown) track.done(true);
  if (reduceMotion() || from === to) finish();
  else track.element.addEventListener("transitionend", end);
}

export const drawerTrack = (element: HTMLElement, done: (shown: boolean) => void): Track => ({
  element,
  shade: element.previousElementSibling as HTMLElement,
  hidden: element.offsetWidth,
  shown: 0,
  done,
});

const ownSwipe = (target: Element, shell: Element) => {
  for (let node: Element | null = target; node && node !== shell; node = node.parentElement) {
    if (node.matches("input, textarea, [contenteditable='true']")) return true;
    const style = getComputedStyle(node);
    if (style.touchAction === "none") return true;
    if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(style.overflowX)) return true;
  }
  return false;
};

type Panels = { closedRoom: () => string | undefined; setMembers: (open: boolean) => void };

type Point = { x: number; time: number };

const trailSpan = 100;

const velocity = (trail: Point[], now: number) => {
  const first = trail[0]!;
  const last = trail.at(-1)!;
  const distance = last.x - first.x;
  return now - last.time > trailSpan || Math.abs(distance) < 24 ? 0 : distance / Math.max(16, last.time - first.time);
};

export function swipePanels(shell: HTMLElement, panels: Panels) {
  let start: { x: number; y: number; time: number; target: Element } | undefined;
  let drag: { track: Track; from: number; trail: Point[] } | undefined;
  let frame = 0;
  let unfollow = () => {};

  const pick = (target: Element, x: number, dx: number): { track: Track; from: number } | undefined => {
    if (settling || ownSwipe(target, shell)) return;
    const main = shell.querySelector<HTMLElement>(".main")!;
    const open = shell.querySelector<HTMLElement>(".member-drawer");
    if (open) return dx > 0 ? { track: drawerTrack(open, (shown) => !shown && panels.setMembers(false)), from: 0 } : undefined;
    if (layered()) return;
    const width = main.offsetWidth;
    if (!shell.classList.contains("has-room")) {
      const id = panels.closedRoom();
      if (dx > 0 || !id || !main.querySelector(".room")) return;
      return { track: { element: main, hidden: width, shown: 0, done: (shown) => shown && goToRoom(id) }, from: width };
    }
    if (dx > 0) return { track: { element: main, hidden: 0, shown: width, done: (shown) => shown && goToRoom(undefined) }, from: 0 };
    if (!main.querySelector(".room-actions [aria-label='Members']")) return;
    if (target.closest(".room-main .message") && x < innerWidth - edge) return;
    panels.setMembers(true);
    const drawer = shell.querySelector<HTMLElement>(".member-drawer");
    if (!drawer) return void panels.setMembers(false);
    const track = drawerTrack(drawer, (shown) => !shown && panels.setMembers(false));
    return { track, from: track.hidden };
  };

  const settle = (speed = 0) => {
    const done = drag;
    start = drag = undefined;
    unfollow();
    cancelAnimationFrame(frame);
    frame = 0;
    if (!done) return;
    const x = done.trail.at(-1)!.x;
    const toward = Math.sign(done.track.shown - done.track.hidden);
    const shown = Math.abs(speed) > 0.4 ? Math.sign(speed) === toward : progress(done.track, x) > 0.5;
    slide(done.track, x, shown);
  };

  const onMove = (event: TouchEvent) => {
    if (!start) return;
    const touch = event.touches[0]!;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!drag) {
      if (Math.hypot(dx, dy) < 10) return;
      const picked = Math.abs(dx) > Math.abs(dy) * 1.5 ? pick(start.target, start.x, dx) : undefined;
      if (!picked) return settle();
      hold(picked.track);
      paint(picked.track, picked.from);
      drag = { ...picked, trail: [{ x: picked.from, time: start.time }] };
    }
    event.preventDefault();
    const { track, from } = drag;
    const x = Math.min(Math.max(from + dx, Math.min(track.hidden, track.shown)), Math.max(track.hidden, track.shown));
    drag.trail = [...drag.trail.filter((point) => event.timeStamp - point.time <= trailSpan), { x, time: event.timeStamp }];
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (drag) paint(drag.track, drag.trail.at(-1)!.x);
    });
  };

  const onEnd = (event: TouchEvent) => settle(drag && velocity(drag.trail, event.timeStamp));

  const onCancel = () => settle();

  const follow = (target: HTMLElement) => {
    target.addEventListener("touchend", onEnd);
    target.addEventListener("touchcancel", onCancel);
    unfollow = () => {
      target.removeEventListener("touchend", onEnd);
      target.removeEventListener("touchcancel", onCancel);
      unfollow = () => {};
    };
  };

  const onStart = (event: TouchEvent) => {
    settle();
    const touch = event.touches[0]!;
    if (event.touches.length > 1) return;
    start = { x: touch.clientX, y: touch.clientY, time: event.timeStamp, target: event.target as Element };
    follow(event.target as HTMLElement);
  };

  shell.addEventListener("touchstart", onStart, { passive: true });
  shell.addEventListener("touchmove", onMove, { passive: false });
  return () => {
    settle();
    shell.removeEventListener("touchstart", onStart);
    shell.removeEventListener("touchmove", onMove);
  };
}
