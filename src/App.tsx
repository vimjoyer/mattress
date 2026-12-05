import { createMemo, Show } from "solid-js";
import { session } from "./matrix/session";
import { Login } from "./Login";
import { Shell } from "./Shell";
import { TabLock } from "./TabLock";

export function App() {
  const account = createMemo(() => {
    const current = session();
    return current && `${current.userId} ${current.deviceId}`;
  });
  return (
    <Show when={account()} keyed fallback={<Login />}>
      {(account) => (
        <TabLock name={account}>
          <Shell session={session()!} />
        </TabLock>
      )}
    </Show>
  );
}
