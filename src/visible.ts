import { onCleanup } from "solid-js";

type Callback = (visible: boolean) => void;

const observers = new Map<string, IntersectionObserver>();
const callbacks = new WeakMap<Element, Map<string, Callback>>();

function observer(margin: string) {
  const existing = observers.get(margin);
  if (existing) return existing;
  const created = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) callbacks.get(entry.target)?.get(margin)?.(entry.isIntersecting);
    },
    { rootMargin: margin },
  );
  observers.set(margin, created);
  return created;
}

export function observeVisible(element: Element, callback: Callback, margin = "0px") {
  const map = callbacks.get(element) ?? new Map<string, Callback>();
  callbacks.set(element, map);
  map.set(margin, callback);
  observer(margin).observe(element);
  onCleanup(() => {
    observer(margin).unobserve(element);
    map.delete(margin);
  });
}
