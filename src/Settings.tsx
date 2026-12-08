import { createMemo, createSignal, For, onCleanup, onMount, Show, type Component } from "solid-js";
import { Dynamic, Portal } from "solid-js/web";
import {
  Ban,
  Bell,
  DoorOpen,
  EyeOff,
  Image,
  Info,
  Keyboard as KeyboardIcon,
  Lock,
  LogOut,
  MonitorSmartphone,
  MousePointerClick,
  Palette,
  Pin,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  UserRound,
  Wrench,
  X,
} from "lucide-solid";
import { Avatar } from "./Avatar";
import { ask, failed, isAsking, warm } from "./controls";
import { EmojiSettings, RoomEmojiSettings } from "./EmojiSettings";
import { capabilities, ignoredUsers, pushRules, threePids } from "./matrix/actions";
import { call, leaveRoom, state } from "./matrix/client";
import { Account } from "./sections/Account";
import { Appearance } from "./sections/Appearance";
import { About, Advanced, Behavior, Keyboard, Media, Privacy } from "./sections/Basics";
import { Encryption } from "./sections/Encryption";
import { Notifications } from "./sections/Notifications";
import { entries } from "./sections/registry";
import { RoomBans, RoomGeneral, RoomNotifications, RoomRoles, RoomSecurity } from "./sections/Room";
import { Sessions } from "./sections/Sessions";
import { closeSettings, type SettingsTarget } from "./SettingsHost";
import { closeOnBack } from "./nav";
import { phone } from "./panes";
import { PinnedList } from "./Pins";
import "./Settings.css";

export { Verification } from "./Verification";

type Section = { id: string; label: string; icon: Component<{ size: number }>; view: Component };

type Hit = { label: string; section: string; anchor?: string; group?: string; hint?: string };

const userSections = (onSignOut: () => void): Section[] => [
  { id: "account", label: "Account", icon: UserRound, view: () => <Account onSignOut={onSignOut} /> },
  { id: "sessions", label: "Sessions", icon: MonitorSmartphone, view: Sessions },
  { id: "encryption", label: "Encryption", icon: ShieldCheck, view: Encryption },
  { id: "notifications", label: "Notifications", icon: Bell, view: Notifications },
  { id: "privacy", label: "Privacy", icon: EyeOff, view: Privacy },
  { id: "behavior", label: "Behavior", icon: MousePointerClick, view: Behavior },
  { id: "appearance", label: "Appearance", icon: Palette, view: Appearance },
  { id: "media", label: "Media", icon: Image, view: Media },
  { id: "emoji", label: "Emoji", icon: Smile, view: EmojiSettings },
  { id: "keyboard", label: "Keyboard", icon: KeyboardIcon, view: Keyboard },
  { id: "advanced", label: "Advanced", icon: Wrench, view: Advanced },
  { id: "about", label: "About", icon: Info, view: About },
];

const roomSections = (roomId: string): Section[] => [
  { id: "general", label: "General", icon: SlidersHorizontal, view: () => <RoomGeneral roomId={roomId} /> },
  ...(phone()
    ? [{ id: "pins", label: "Pinned messages", icon: Pin, view: () => <PinnedList roomId={roomId} onJump={closeSettings} /> }]
    : []),
  { id: "security", label: "Security", icon: Lock, view: () => <RoomSecurity roomId={roomId} /> },
  { id: "roles", label: "Roles", icon: Shield, view: () => <RoomRoles roomId={roomId} /> },
  { id: "notifications", label: "Notifications", icon: Bell, view: () => <RoomNotifications roomId={roomId} /> },
  { id: "emoji", label: "Emoji", icon: Smile, view: () => <RoomEmojiSettings roomId={roomId} /> },
  { id: "banned", label: "Banned", icon: Ban, view: () => <RoomBans roomId={roomId} /> },
];

const statics: Hit[] = [
  { label: "Avatar", section: "account", anchor: "profile" },
  { label: "Display name", section: "account", anchor: "profile" },
  { label: "Email and phone", section: "account", anchor: "threepids" },
  { label: "Password", section: "account", anchor: "password" },
  { label: "Deactivate account", section: "account", anchor: "deactivate" },
  { label: "Rename this session", section: "sessions", anchor: "session" },
  { label: "Sign out other sessions", section: "sessions", anchor: "sessions" },
  { label: "Verify this session", section: "encryption", anchor: "verify" },
  { label: "Recovery key", section: "encryption", anchor: "backup" },
  { label: "Key backup", section: "encryption", anchor: "backup" },
  { label: "Export room keys", section: "encryption", anchor: "roomkeys" },
  { label: "Import room keys", section: "encryption", anchor: "roomkeys" },
  { label: "Session key", section: "encryption", anchor: "identity" },
  { label: "Reset identity", section: "encryption", anchor: "identity", hint: "Cross-signing" },
  { label: "Desktop notifications", section: "notifications", anchor: "desktopNotifications" },
  { label: "Notify me about", section: "notifications", anchor: "pushrules", hint: "Group chats, direct messages, mentions, @room, invites" },
  { label: "Keywords", section: "notifications", anchor: "keywords" },
  { label: "Room notification levels", section: "notifications", anchor: "roomlevels" },
  { label: "Ignored users", section: "privacy", anchor: "ignored", hint: "Block" },
  { label: "Theme", section: "appearance", anchor: "theme", hint: "Colors" },
  { label: "Klipy API key", section: "media", anchor: "klipyKey", hint: "GIF" },
  { label: "Emoji packs", section: "emoji" },
  { label: "Keyboard shortcuts", section: "keyboard", anchor: "shortcuts" },
  { label: "Clear cache and reload", section: "advanced", anchor: "cache" },
  { label: "Version", section: "about", anchor: "about", hint: "Homeserver, session ID" },
];

export function warmSettings() {
  void warm("devices", () => call("devices")).catch(() => {});
  void warm("pushrules", pushRules).catch(() => {});
  void warm("threepids", threePids).catch(() => {});
  void warm("capabilities", capabilities).catch(() => {});
  void warm("ignored", ignoredUsers).catch(() => {});
}

function SearchResults(props: { hits: Hit[]; selected: number; sections: Section[]; onPick: (hit: Hit) => void }) {
  const sectionLabel = (id: string) => props.sections.find((section) => section.id === id)?.label ?? id;
  return (
    <div class="search-results" role="listbox">
      <For each={props.hits} fallback={<p class="hint">No settings match.</p>}>
        {(hit, index) => (
          <button
            class="search-hit"
            role="option"
            aria-selected={index() === props.selected}
            classList={{ selected: index() === props.selected }}
            onClick={() => props.onPick(hit)}
          >
            <span class="search-hit-label">{hit.label}</span>
            <span class="search-hit-where">{[sectionLabel(hit.section), hit.group].filter(Boolean).join(" › ")}</span>
          </button>
        )}
      </For>
    </div>
  );
}

export function Settings(props: { target: SettingsTarget; onSignOut: () => void }) {
  const roomId = props.target.roomId;
  const room = () => (roomId ? state.rooms[roomId] : undefined);
  const sections = roomId ? roomSections(roomId) : userSections(props.onSignOut);
  const [current, setCurrent] = createSignal(
    sections.find((section) => section.id === props.target.section)?.id ?? sections[0]!.id,
  );
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const section = createMemo(() => sections.find((entry) => entry.id === current()) ?? sections[0]!);
  let main!: HTMLElement;
  let search: HTMLInputElement | undefined;

  const index: Hit[] = [
    ...entries.map((entry) => ({ label: entry.label, section: entry.section, anchor: entry.key, group: entry.group, hint: entry.hint })),
    ...statics,
    ...sections.map((entry) => ({ label: entry.label, section: entry.id })),
  ];

  const hits = createMemo(() => {
    const words = query().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const text = (hit: Hit) => `${hit.label} ${hit.group ?? ""} ${hit.hint ?? ""} ${hit.section}`.toLowerCase();
    return index
      .filter((hit) => words.every((word) => text(hit).includes(word)))
      .sort((a, b) => Number(!a.label.toLowerCase().startsWith(words[0]!)) - Number(!b.label.toLowerCase().startsWith(words[0]!)))
      .slice(0, 12);
  });

  const open = (id: string) => {
    setCurrent(id);
    main.scrollTop = 0;
  };

  const pick = (hit: Hit) => {
    setQuery("");
    if (search) search.value = "";
    open(hit.section);
    if (!hit.anchor) return;
    requestAnimationFrame(() => {
      const target = main.querySelector<HTMLElement>(`[data-setting="${CSS.escape(hit.anchor!)}"]`);
      if (!target) return;
      target.scrollIntoView({ block: "center" });
      target.classList.remove("flash");
      void target.offsetWidth;
      target.classList.add("flash");
    });
  };

  const onKey = (event: KeyboardEvent) => {
    if (isAsking() || event.defaultPrevented) return;
    if (event.key === "Escape") {
      if (query()) {
        setQuery("");
        if (search) search.value = "";
      } else closeSettings();
      return;
    }
    const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, select");
    if (search && !typing && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) search.focus();
  };

  onMount(() => addEventListener("keydown", onKey));
  onCleanup(() => removeEventListener("keydown", onKey));
  onCleanup(closeOnBack(closeSettings));

  const signOut = async () => {
    const confirmed = await ask({
      title: "Sign out?",
      message: state.crypto.backup
        ? undefined
        : "This session has no key backup. Save your recovery key in Encryption first, or you lose access to your encrypted messages.",
      confirm: "Sign out",
      icon: LogOut,
      danger: true,
    });
    if (confirmed === undefined) return;
    closeSettings();
    props.onSignOut();
  };

  const leave = async () => {
    const confirmed = await ask({
      title: `Leave ${room()?.name ?? "room"}?`,
      message: "You can rejoin later if the room is public or someone invites you.",
      confirm: "Leave",
      icon: DoorOpen,
      danger: true,
    });
    if (confirmed === undefined || !roomId) return;
    leaveRoom(roomId).catch(failed("Couldn't leave the room"));
    closeSettings();
  };

  return (
    <Portal>
      <div class="settings" role="dialog" aria-modal="true" aria-label="Settings">
        <nav class="settings-nav">
          <div class="settings-nav-inner">
            <Show
              when={room()}
              fallback={
                <label class="settings-search">
                  <Search size={16} />
                  <input
                    ref={search}
                    placeholder="Search settings"
                    aria-label="Search settings"
                    onInput={(event) => {
                      setQuery(event.currentTarget.value);
                      setSelected(0);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        event.preventDefault();
                        const step = event.key === "ArrowDown" ? 1 : -1;
                        setSelected((index) => Math.max(0, Math.min(hits().length - 1, index + step)));
                      }
                      if (event.key === "Enter" && hits()[selected()]) pick(hits()[selected()]!);
                    }}
                  />
                </label>
              }
            >
              {(current) => (
                <div class="settings-room">
                  <Avatar id={current().id} name={current().name} mxc={current().avatar} size={28} square={!current().dm} />
                  <span>{current().name}</span>
                </div>
              )}
            </Show>
            <For each={sections}>
              {(entry) => (
                <button
                  class="settings-tab"
                  classList={{ active: !query() && current() === entry.id }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    setQuery("");
                    if (search) search.value = "";
                    open(entry.id);
                  }}
                >
                  <Dynamic component={entry.icon} size={18} />
                  {entry.label}
                </button>
              )}
            </For>
            <hr />
            <Show
              when={roomId}
              fallback={
                <button class="settings-tab danger" onClick={signOut}>
                  <LogOut size={18} />
                  Sign out
                </button>
              }
            >
              <button class="settings-tab danger" onClick={leave}>
                <DoorOpen size={18} />
                Leave room
              </button>
            </Show>
          </div>
        </nav>
        <main class="settings-main" ref={main}>
          <div class="settings-content">
            <Show
              when={query()}
              fallback={
                <>
                  <h1>{section().label}</h1>
                  <Dynamic component={section().view} />
                </>
              }
            >
              <h1>Search</h1>
              <SearchResults hits={hits()} selected={selected()} sections={sections} onPick={pick} />
            </Show>
          </div>
          <button class="settings-close" onClick={closeSettings} aria-label="Close settings" title="Close">
            <span class="settings-close-icon">
              <X size={20} />
            </span>
            <kbd>Esc</kbd>
          </button>
        </main>
      </div>
    </Portal>
  );
}
