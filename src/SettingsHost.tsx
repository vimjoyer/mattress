import { createSignal, lazy, onCleanup, onMount, Show } from "solid-js";
import { state } from "./matrix/client";

export type SettingsTarget = { roomId?: string; section?: string };

const loadSettings = () => import("./Settings");
const Settings = lazy(() => loadSettings().then((module) => ({ default: module.Settings })));
const Verification = lazy(() => loadSettings().then((module) => ({ default: module.Verification })));

const [target, setTarget] = createSignal<SettingsTarget>();

export { target as settingsTarget };

export const openSettings = (section?: string) => setTarget({ section });

export const openRoomSettings = (roomId: string, section?: string) => setTarget({ roomId, section });

export const closeSettings = () => setTarget(undefined);

export function SettingsHost(props: { onSignOut: () => void }) {
  const onKey = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key === ",") {
      event.preventDefault();
      setTarget((current) => (current ? undefined : {}));
    }
  };
  onMount(() => {
    addEventListener("keydown", onKey);
    requestIdleCallback(() => void loadSettings().then((module) => module.warmSettings()));
  });
  onCleanup(() => {
    removeEventListener("keydown", onKey);
    setTarget(undefined);
  });
  return (
    <>
      <Show when={target()} keyed>
        {(current) => <Settings target={current} onSignOut={props.onSignOut} />}
      </Show>
      <Show when={state.verification}>
        <Verification />
      </Show>
    </>
  );
}
