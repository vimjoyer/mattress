import { onCleanup, onMount, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { closeOnBack, closeOnNavigate } from "./nav";
import { reduceMotion } from "./settings";
import "./BottomSheet.css";

type Drag = { x: number; y: number; time: number; offset: number; active: boolean };

export function BottomSheet(props: { label: string; class?: string; onClose: () => void; children: JSX.Element }) {
  let backdrop!: HTMLDivElement;
  let panel!: HTMLDivElement;
  let drag: Drag | undefined;
  let closing = false;
  let disposed = false;

  const shift = (offset: number) => {
    panel.style.transform = offset ? `translateY(${offset}px)` : "";
    backdrop.style.opacity = offset ? String(1 - offset / panel.offsetHeight) : "";
  };

  const slide = (from: number, to: number) => {
    const options = { duration: reduceMotion() ? 0 : 240, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
    const height = panel.offsetHeight;
    shift(to);
    backdrop.animate([{ opacity: 1 - from / height }, { opacity: 1 - to / height }], options);
    return panel.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], options).finished;
  };

  const close = (from = 0) => {
    if (closing) return;
    closing = true;
    panel.removeAttribute("aria-modal");
    void slide(from, panel.offsetHeight).then(() => !disposed && props.onClose());
  };

  const scrolled = (target: EventTarget | null) => {
    for (let node = target as Element | null; node; node = node === panel ? null : node.parentElement)
      if (node.scrollTop > 0) return true;
    return false;
  };

  const onStart = (event: TouchEvent) => {
    const touch = event.touches[0]!;
    const handle = (event.target as Element).closest(".bottom-sheet-handle");
    drag =
      event.touches.length === 1 && (handle || !scrolled(event.target))
        ? { x: touch.clientX, y: touch.clientY, time: event.timeStamp, offset: 0, active: false }
        : undefined;
  };

  const onMove = (event: TouchEvent) => {
    if (!drag) return;
    const touch = event.touches[0]!;
    const dx = touch.clientX - drag.x;
    const dy = touch.clientY - drag.y;
    if (!drag.active && Math.hypot(dx, dy) < 8) return;
    if (!drag.active && dy <= Math.abs(dx)) return void (drag = undefined);
    drag.active = true;
    event.preventDefault();
    drag.offset = Math.max(0, dy);
    shift(drag.offset);
  };

  const onEnd = (event: TouchEvent) => {
    const done = drag;
    drag = undefined;
    if (!done?.active) return;
    if (done.offset > panel.offsetHeight / 3 || done.offset / (event.timeStamp - done.time) > 0.5) close(done.offset);
    else void slide(done.offset, 0);
  };

  onMount(() => {
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    panel.addEventListener("touchstart", onStart, { passive: true });
    panel.addEventListener("touchmove", onMove, { passive: false });
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onEnd);
  });
  const opener = document.activeElement;
  onCleanup(closeOnBack(() => close()));
  onCleanup(closeOnNavigate(props.onClose));
  onCleanup(() => {
    disposed = true;
    if (opener instanceof HTMLElement && opener.closest(".bottom-sheet")) opener.focus({ preventScroll: true });
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  return (
    <Portal>
      <div ref={backdrop} class="bottom-sheet-backdrop" onClick={() => close()} />
      <div
        ref={panel}
        class={`bottom-sheet ${props.class ?? ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div class="bottom-sheet-handle" />
        {props.children}
      </div>
    </Portal>
  );
}
