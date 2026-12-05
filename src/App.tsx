import { Show } from "solid-js";
import { LogOut } from "lucide-solid";
import { logout } from "./matrix/api";
import { saveSession, session } from "./matrix/session";
import { Login } from "./Login";

export function App() {
  const signOut = async () => {
    const current = session();
    saveSession(undefined);
    if (current) await logout(current).catch(() => {});
  };

  return (
    <Show when={session()} fallback={<Login />}>
      {(current) => (
        <main class="home">
          <span>{current().userId}</span>
          <button class="button" onClick={signOut}>
            <LogOut size={16} />
            Sign out
          </button>
        </main>
      )}
    </Show>
  );
}
