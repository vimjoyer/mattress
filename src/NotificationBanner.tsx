import { Show } from "solid-js";
import { BellRing, X } from "lucide-solid";
import { askingForNotifications, enableNotifications, stopAskingForNotifications } from "./notify";
import "./EncryptionBanner.css";

export function NotificationBanner() {
  return (
    <Show when={askingForNotifications()}>
      <div class="key-banner">
        <span class="key-banner-icon">
          <BellRing size={18} />
        </span>
        <strong class="key-banner-title">Desktop notifications</strong>
        <button class="button primary" onClick={() => void enableNotifications()}>
          Enable
        </button>
        <button class="icon-button" onClick={stopAskingForNotifications} aria-label="Dismiss" title="Dismiss">
          <X size={16} />
        </button>
      </div>
    </Show>
  );
}
