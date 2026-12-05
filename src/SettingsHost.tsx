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
  onMount(() => {
    requestIdleCallback(() => void loadSettings().then((module) => module.warmSettings()));
  });
  onCleanup(() => setTarget(undefined));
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
