import { createMemo, Show } from "solid-js";
import { session } from "./matrix/session";
import { Login } from "./Login";
import { Shell } from "./Shell";

export function App() {
  const account = createMemo(() => {
    const current = session();
    return current && `${current.userId} ${current.deviceId}`;
  });
  return (
    <Show when={account()} keyed fallback={<Login />}>
      {(_account) => <Shell session={session()!} />}
    </Show>
  );
}
