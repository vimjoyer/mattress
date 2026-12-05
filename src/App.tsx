import { Show } from "solid-js";
import { session } from "./matrix/session";
import { Login } from "./Login";
import { Shell } from "./Shell";

export function App() {
  return (
    <Show when={session()} keyed fallback={<Login />}>
      {(current) => <Shell session={current} />}
    </Show>
  );
}
