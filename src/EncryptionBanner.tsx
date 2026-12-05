import { createMemo, createSignal, Show } from "solid-js";
import { KeyRound, ShieldAlert, X } from "lucide-solid";
import { state } from "./matrix/client";
import { openSettings } from "./SettingsHost";
import "./EncryptionBanner.css";

const dismissedKey = "mattress.banner";

const [dismissed, setDismissed] = createSignal(localStorage.getItem(dismissedKey));

export function EncryptionBanner() {
  const notice = createMemo(() => {
    const crypto = state.crypto;
    if (!crypto.ready || !Object.values(state.rooms).some((room) => room.encrypted)) return undefined;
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
        <div class="key-banner">
          <button class="key-banner-main" onClick={() => openSettings("encryption")}>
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
