import { createMemo, Show } from "solid-js";
import { AtSign, House, Palette, Settings, UserRound } from "lucide-solid";
import { Avatar } from "./Avatar";
import { state } from "./matrix/client";
import { session } from "./matrix/session";
import { openSheet } from "./menu";
import { goToRoom, page } from "./nav";
import { StatusPanel } from "./Presence";
import { openSettings } from "./SettingsHost";
import { mentionTotal } from "./Sidebar";
import "./TabBar.css";

function You() {
  const me = () => session()?.userId ?? "";
  const name = () => state.profile.name ?? me();
  return (
    <>
      <div class="you">
        <Avatar id={me()} name={name()} mxc={state.profile.avatar} size={56} presence={me()} />
        <span class="you-names">
          <span class="you-name">{name()}</span>
          <span class="you-id">{me()}</span>
        </span>
      </div>
      <Show when={state.presenceSupported}>
        <StatusPanel />
      </Show>
    </>
  );
}

const openYou = () =>
  openSheet({
    label: "You",
    head: You,
    items: [
      { label: "Edit profile", icon: UserRound, action: () => openSettings("account") },
      { label: "Appearance", icon: Palette, action: () => openSettings("appearance") },
      { label: "Settings", icon: Settings, action: () => openSettings() },
    ],
  });

export function TabBar() {
  const mentions = createMemo(mentionTotal);
  const me = () => session()?.userId ?? "";
  return (
    <nav class="tab-bar" aria-label="Tabs">
      <button class="tab" classList={{ active: !page() }} onClick={() => goToRoom(undefined)}>
        <span class="tab-icon">
          <House size={22} />
        </span>
        Home
      </button>
      <button class="tab" classList={{ active: page() === "mentions" }} onClick={() => goToRoom("mentions")}>
        <span class="tab-icon">
          <AtSign size={22} />
          <Show when={mentions()}>
            <span class="badge mention">{mentions() > 99 ? "99+" : mentions()}</span>
          </Show>
        </span>
        Mentions
      </button>
      <button class="tab" onClick={openYou}>
        <span class="tab-icon">
          <Avatar id={me()} name={state.profile.name ?? me()} mxc={state.profile.avatar} size={24} />
        </span>
        You
      </button>
    </nav>
  );
}
