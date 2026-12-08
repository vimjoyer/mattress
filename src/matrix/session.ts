import { createSignal } from "solid-js";
import type { Expired, Session } from "./api";

const storageKey = "mattress.session";
const expiredKey = "mattress.expired";

const load = <T>(key: string): T | undefined => {
  const stored = localStorage.getItem(key);
  return stored ? (JSON.parse(stored) as T) : undefined;
};

const store = (key: string, value: unknown) =>
  value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key);

const [session, setSession] = createSignal(load<Session>(storageKey));
const [expired, setExpired] = createSignal(load<Expired>(expiredKey));

export { expired, session };

export function saveSession(next: Session | undefined) {
  store(storageKey, next);
  setSession(next);
  if (next) saveExpired(undefined);
}

export function saveExpired(next: Expired | undefined) {
  store(expiredKey, next);
  setExpired(next);
}

addEventListener("storage", (event: StorageEvent) => {
  if (event.key === storageKey) setSession(load<Session>(storageKey));
  if (event.key === expiredKey) setExpired(load<Expired>(expiredKey));
});
