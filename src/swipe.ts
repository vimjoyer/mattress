import { goBack, goToRoom, layered } from "./nav";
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

export function swipePanels(shell: HTMLElement, panels: Panels) {
  let start: { x: number; y: number; target: Element } | undefined;
  let drag: { track: Track; from: number; x: number; time: number; speed: number } | undefined;
  let frame = 0;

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
    if (dx > 0) return { track: { element: main, hidden: 0, shown: width, done: (shown) => shown && goBack() }, from: 0 };
    if (!main.querySelector(".room-actions [aria-label='Members']")) return;
    if (target.closest(".room-main .message") && x < innerWidth - edge) return;
    panels.setMembers(true);
    const track = drawerTrack(shell.querySelector(".member-drawer")!, (shown) => !shown && panels.setMembers(false));
    return { track, from: track.hidden };
  };

  const onStart = (event: TouchEvent) => {
    const touch = event.touches[0]!;
    drag = undefined;
    start = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY, target: event.target as Element } : undefined;
  };

  const onMove = (event: TouchEvent) => {
    if (!start) return;
    const touch = event.touches[0]!;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!drag) {
      if (Math.hypot(dx, dy) < 10) return;
      const picked = Math.abs(dx) > Math.abs(dy) * 1.5 ? pick(start.target, start.x, dx) : undefined;
      if (!picked) return void (start = undefined);
      hold(picked.track);
      paint(picked.track, picked.from);
      drag = { ...picked, x: picked.from, time: event.timeStamp, speed: 0 };
    }
    event.preventDefault();
    const { track, from } = drag;
    const x = Math.min(Math.max(from + dx, Math.min(track.hidden, track.shown)), Math.max(track.hidden, track.shown));
    drag.speed = (x - drag.x) / Math.max(1, event.timeStamp - drag.time);
    drag.x = x;
    drag.time = event.timeStamp;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (drag) paint(drag.track, drag.x);
    });
  };

  const onEnd = (event?: TouchEvent) => {
    const done = drag;
    start = drag = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    if (!done) return;
    const toward = Math.sign(done.track.shown - done.track.hidden);
    const speed = event && event.timeStamp - done.time > 100 ? 0 : done.speed;
    const shown = Math.abs(speed) > 0.4 ? Math.sign(speed) === toward : progress(done.track, done.x) > 0.5;
    slide(done.track, done.x, shown);
  };

  shell.addEventListener("touchstart", onStart, { passive: true });
  shell.addEventListener("touchmove", onMove, { passive: false });
  shell.addEventListener("touchend", onEnd);
  shell.addEventListener("touchcancel", onEnd);
  return () => {
    onEnd();
    shell.removeEventListener("touchstart", onStart);
    shell.removeEventListener("touchmove", onMove);
    shell.removeEventListener("touchend", onEnd);
    shell.removeEventListener("touchcancel", onEnd);
  };
}
