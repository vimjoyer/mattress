import { createMemo, createSignal, Show, type JSX } from "solid-js";
import { KeyRound, MonitorSmartphone, ShieldAlert, X, type LucideProps } from "lucide-solid";
import { state } from "./matrix/client";
import { openSettings } from "./SettingsHost";
import "./EncryptionBanner.css";

const dismissedKey = "mattress.banner";

type Notice = {
  id: string;
  icon: (props: LucideProps) => JSX.Element;
  title: string;
  hint: string;
  section?: string;
  warning?: boolean;
};

const [dismissed, setDismissed] = createSignal(localStorage.getItem(dismissedKey));

export function EncryptionBanner() {
  const notice = createMemo((): Notice | undefined => {
    const crypto = state.crypto;
    if (!crypto.ready) return undefined;
    const fresh = crypto.newDevices ?? [];
    if (fresh.length) {
      return {
        id: `new:${fresh.map((device) => device.id).join(",")}`,
        icon: MonitorSmartphone,
        title: fresh.length === 1 ? "New session signed in" : `${fresh.length} new sessions signed in`,
        hint: fresh.length === 1 ? (fresh[0]!.name ?? fresh[0]!.id) : "Verify or sign them out",
        section: "sessions",
        warning: true,
      };
    }
    if (!Object.values(state.rooms).some((room) => room.encrypted)) return undefined;
    if (crypto.identity && !crypto.verified) {
      return { id: "verify", icon: ShieldAlert, title: "Verify this session", hint: "Unlock encrypted history" };
    }
    if (crypto.backup) return undefined;
    if (crypto.recovery) return { id: "restore", icon: KeyRound, title: "Restore your keys", hint: "Use your recovery key" };
    return { id: "backup", icon: KeyRound, title: "Back up your keys", hint: "Set up recovery" };
  });

  const dismiss = (id: string) => {
    localStorage.setItem(dismissedKey, id);
    setDismissed(id);
  };

  return (
    <Show when={notice()?.id !== dismissed() && notice()}>
      {(current) => (
        <div class="key-banner" classList={{ warning: current().warning }}>
          <button class="key-banner-main" onClick={() => openSettings(current().section ?? "encryption")}>
            <span class="key-banner-icon">
              {current().icon({ size: 18 })}
            </span>
            <span class="key-banner-text">
              <strong>{current().title}</strong>
              <span>{current().hint}</span>
            </span>
          </button>
          <button class="icon-button" onClick={() => dismiss(current().id)} aria-label="Dismiss" title="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
    </Show>
  );
}
