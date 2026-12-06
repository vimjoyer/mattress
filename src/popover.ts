import { closeOnBack } from "./nav";

export type Side = "top" | "bottom" | "left" | "right";

const margin = 8;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

const fits = (anchor: DOMRect, width: number, height: number, side: Side, gap: number) => {
  if (side === "top") return anchor.top - gap - height >= margin;
  if (side === "bottom") return anchor.bottom + gap + height <= innerHeight - margin;
  if (side === "left") return anchor.left - gap - width >= margin;
  return anchor.right + gap + width <= innerWidth - margin;
};

export function place(anchor: DOMRect, width: number, height: number, preferred: Side = "top", gap = 8) {
  const side = fits(anchor, width, height, preferred, gap) ? preferred : opposite[preferred];
  const vertical = side === "top" || side === "bottom";
  const left = vertical
    ? anchor.right - width
    : side === "left"
      ? anchor.left - gap - width
      : anchor.right + gap;
  const top = vertical
    ? side === "top"
      ? anchor.top - gap - height
      : anchor.bottom + gap
    : anchor.top;
  return {
    left: clamp(left, margin, innerWidth - width - margin),
    top: clamp(top, margin, innerHeight - height - margin),
  };
}

export function dismiss(
  element: () => HTMLElement | undefined,
  anchor: () => Element | undefined,
  close: () => void,
  escape = close,
) {
  const onPointer = (event: PointerEvent) => {
    const target = event.target as Node;
    if (element()?.contains(target) || anchor()?.contains(target)) return;
    close();
  };
  addEventListener("pointerdown", onPointer, true);
  addEventListener("resize", close);
  const release = closeOnBack(close);
  const stopEscape = closeOnEscape(escape);
  return () => {
    release();
    stopEscape();
    removeEventListener("pointerdown", onPointer, true);
    removeEventListener("resize", close);
  };
}

export function closeOnEscape(close: () => void) {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  addEventListener("keydown", onKey, true);
  return () => removeEventListener("keydown", onKey, true);
}
