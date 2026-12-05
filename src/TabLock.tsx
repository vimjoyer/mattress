import { createSignal, type JSX, Match, onCleanup, Switch } from "solid-js";
import { AppWindow, MonitorDown } from "lucide-solid";
import "./TabLock.css";

export function TabLock(props: { name: string; children: JSX.Element }) {
  const [owned, setOwned] = createSignal<boolean | undefined>(navigator.locks ? undefined : true);
  let release = () => {};
  const hold = (steal: boolean) => {
    const held = new Promise<void>((resolve) => (release = resolve));
    void navigator.locks
      .request(`mattress ${props.name}`, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        setOwned(!!lock);
        return lock ? held : undefined;
      })
      .catch(() => setOwned(false));
  };
  if (navigator.locks) hold(false);
  onCleanup(() => release());
  return (
    <Switch>
      <Match when={owned() === true}>{props.children}</Match>
      <Match when={owned() === false}>
        <main class="tab-lock">
          <AppWindow size={48} />
          <h1>Mattress is open in another tab</h1>
          <button class="button primary" type="button" onClick={() => hold(true)}>
            <MonitorDown size={18} />
            Use here
          </button>
        </main>
      </Match>
    </Switch>
  );
}
