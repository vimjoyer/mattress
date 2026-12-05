type Options = {
  item: string;
  handle?: string;
  onDrop: (from: number, to: number) => void;
};

const threshold = 5;

export function sortable(container: HTMLElement, options: Options) {
  const onPointerDown = (start: PointerEvent) => {
    if (start.button !== 0) return;
    const target = start.target as Element;
    if (options.handle && !target.closest(options.handle)) return;
    const item = target.closest<HTMLElement>(options.item);
    if (!item || !container.contains(item)) return;
    const items = [...container.querySelectorAll<HTMLElement>(options.item)].filter(
      (element) => element.parentElement === item.parentElement,
    );
    if (items.length < 2) return;
    const from = items.indexOf(item);
    const rects = items.map((element) => element.getBoundingClientRect());
    const gap = from > 0 ? rects[from]!.top - rects[from - 1]!.bottom : rects[1]!.top - rects[0]!.bottom;
    const step = rects[from]!.height + gap;
    const middle = (index: number) => rects[index]!.top + rects[index]!.height / 2;
    const minimum = rects[0]!.top - rects[from]!.top;
    const maximum = rects.at(-1)!.bottom - rects[from]!.bottom;
    let to = from;
    let dragging = false;

    const onMove = (event: PointerEvent) => {
      const offset = Math.min(maximum, Math.max(minimum, event.clientY - start.clientY));
      if (!dragging) {
        if (Math.abs(event.clientY - start.clientY) < threshold) return;
        dragging = true;
        container.classList.add("sorting");
        item.classList.add("dragging");
      }
      const top = rects[from]!.top + offset;
      const bottom = rects[from]!.bottom + offset;
      to = items.filter((_, index) => index !== from && middle(index) < (index > from ? bottom : top)).length;
      item.style.transform = `translateY(${offset}px)`;
      items.forEach((element, index) => {
        if (index === from) return;
        const shift = index > from && index <= to ? -step : index < from && index >= to ? step : 0;
        element.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };

    const onUp = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      if (!dragging) return;
      const swallow = (event: MouseEvent) => event.preventDefault();
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }));
      for (const element of items) element.style.transform = "";
      item.classList.remove("dragging");
      container.classList.remove("sorting");
      if (to !== from) options.onDrop(from, to);
    };

    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);
  };

  container.addEventListener("pointerdown", onPointerDown);
  return () => container.removeEventListener("pointerdown", onPointerDown);
}
