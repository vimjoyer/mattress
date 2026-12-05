import { createSignal } from "solid-js";
import type { Session } from "./api";

const storageKey = "mattress.session";

const load = (): Session | undefined => {
  const stored = localStorage.getItem(storageKey);
  return stored ? (JSON.parse(stored) as Session) : undefined;
};

const [session, setSession] = createSignal(load());

export { session };

export function saveSession(next: Session | undefined) {
  if (next) localStorage.setItem(storageKey, JSON.stringify(next));
  else localStorage.removeItem(storageKey);
  setSession(next);
}
