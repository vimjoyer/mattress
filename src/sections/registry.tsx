import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import { ArrowRight, Plus, X } from "lucide-solid";
import { Field, Group, Row, Segmented, Toggle } from "../controls";
import { openEmojiPicker } from "../EmojiPicker";
import { ReactionKey } from "../Message";
import { domain } from "../mirrors";
import { playSound } from "../notify";
import { gifSearch, setSetting, settings, type Settings } from "../settings";

type Choice = { value: string | number; label: string };

type Control =
  | { kind: "toggle" }
  | { kind: "choice"; options: Choice[] }
  | { kind: "range"; min: number; max: number; step: number; format: (value: number) => string }
  | { kind: "reactions" };

export type Entry = {
  key: keyof Settings;
  section: string;
  group: string;
  label: string;
  hint?: string;
  control: Control;
  after?: () => JSX.Element;
};

const toggle: Control = { kind: "toggle" };
const percent = (value: number) => `${Math.round(value * 100)}%`;
const choice = (...options: [string | number, string][]): Control => ({
  kind: "choice",
  options: options.map(([value, label]) => ({ value, label })),
});

export const entries: Entry[] = [
  { key: "sendKey", section: "behavior", group: "Composer", label: "Send with", control: choice(["enter", "Enter"], ["ctrlEnter", "Ctrl Enter"]) },
  { key: "spellcheck", section: "behavior", group: "Composer", label: "Spellcheck", control: toggle },
  { key: "markdown", section: "behavior", group: "Composer", label: "Markdown", hint: "Format **bold**, _italic_ and `code` by default.", control: toggle },
  { key: "replaceEmoticons", section: "behavior", group: "Composer", label: "Replace emoticons", hint: "Turn :) into 🙂 as you type.", control: toggle },
  { key: "linkMirrors", section: "behavior", group: "Composer", label: "Link mirrors", hint: "Replace matching domains in links before sending. The path and query stay the same.", control: toggle, after: () => <Mirrors /> },
  { key: "quickReactions", section: "behavior", group: "Composer", label: "Quick reactions", hint: "Shown when you hover a message", control: { kind: "reactions" } },
  { key: "learnReactions", section: "behavior", group: "Composer", label: "Learn quick reactions", hint: "Use the reactions you pick most.", control: toggle },
  { key: "showTypingIndicators", section: "behavior", group: "Timeline", label: "Typing indicators", control: toggle },
  { key: "showReadReceipts", section: "behavior", group: "Timeline", label: "Read receipts", control: toggle },
  { key: "showJoinLeave", section: "behavior", group: "Timeline", label: "Joins and leaves", control: toggle },
  { key: "showProfileChanges", section: "behavior", group: "Timeline", label: "Name and avatar changes", control: toggle },
  { key: "groupMinutes", section: "behavior", group: "Timeline", label: "Group messages within", control: { kind: "range", min: 1, max: 30, step: 1, format: (value) => `${value} min` } },
  { key: "openAt", section: "behavior", group: "Timeline", label: "Open rooms at", control: choice(["bottom", "Latest"], ["unread", "First unread"]) },
  { key: "markReadOnFocus", section: "behavior", group: "Timeline", label: "Mark read only when focused", control: toggle },
  { key: "openOnPress", section: "behavior", group: "Navigation", label: "Open rooms on press", hint: "Faster than waiting for the click to finish.", control: toggle },
  { key: "confirmLeave", section: "behavior", group: "Navigation", label: "Confirm before leaving rooms", control: toggle },
  { key: "membersByDefault", section: "behavior", group: "Navigation", label: "Show member list", control: toggle },

  { key: "fontScale", section: "appearance", group: "Size and color", label: "Text size", control: { kind: "range", min: 0.8, max: 1.35, step: 0.05, format: (value) => `${Math.round(value * 15)} px` } },
  { key: "uiScale", section: "appearance", group: "Size and color", label: "Zoom", control: { kind: "range", min: 0.8, max: 1.5, step: 0.05, format: percent } },
  { key: "saturation", section: "appearance", group: "Size and color", label: "Saturation", control: { kind: "range", min: 0, max: 1.5, step: 0.05, format: percent } },
  { key: "highContrast", section: "appearance", group: "Size and color", label: "High contrast", control: toggle },
  { key: "reduceMotion", section: "appearance", group: "Size and color", label: "Reduce motion", control: toggle },
  { key: "density", section: "appearance", group: "Messages", label: "Density", control: choice(["cozy", "Cozy"], ["compact", "Compact"], ["irc", "IRC"]) },
  { key: "showUsernames", section: "appearance", group: "Messages", label: "Show usernames", hint: "Show @name:server next to display names.", control: toggle },
  { key: "bigEmoji", section: "appearance", group: "Messages", label: "Big emoji", hint: "Enlarge messages that are only emoji.", control: toggle },
  { key: "emojiStyle", section: "appearance", group: "Messages", label: "Emoji style", control: choice(["twemoji", "Twemoji"], ["system", "System"]) },
  { key: "use24h", section: "appearance", group: "Time", label: "Clock", control: choice(["false", "12 hour"], ["true", "24 hour"]) },
  { key: "showSeconds", section: "appearance", group: "Time", label: "Show seconds", control: toggle },
  { key: "relativeTimes", section: "appearance", group: "Time", label: "Relative times", hint: "Show 5 min ago instead of the clock time.", control: toggle },
  { key: "roomAvatars", section: "appearance", group: "Room list", label: "Room avatars", control: toggle },
  { key: "unreadStyle", section: "appearance", group: "Room list", label: "Unread", control: choice(["count", "Counts"], ["dot", "Dots"]) },
  { key: "dmSort", section: "appearance", group: "Room list", label: "Sort direct messages", control: choice(["activity", "Activity"], ["name", "Name"]) },
  { key: "compactRoomList", section: "appearance", group: "Room list", label: "Compact room list", control: toggle },

  { key: "autoplayMedia", section: "media", group: "Playback", label: "Autoplay GIFs and videos", control: toggle },
  { key: "animatedEmoji", section: "media", group: "Playback", label: "Animated emoji and avatars", control: toggle },
  { key: "imageSize", section: "media", group: "Images", label: "Image size", control: choice([200, "Small"], [320, "Medium"], [480, "Large"]) },
  { key: "encryptedImages", section: "media", group: "Images", label: "Show images in encrypted rooms", control: toggle },
  { key: "gifSearch", section: "media", group: "GIFs", label: "GIF search", hint: "Search GIFs with Klipy in the picker.", control: toggle, after: () => <KlipyKey /> },
  { key: "urlPreviews", section: "media", group: "Link previews", label: "In rooms", control: toggle },
  { key: "externalEmbeds", section: "media", group: "Link previews", label: "Load embeds from other sites", hint: "Maps from OpenStreetMap and YouTube players.", control: toggle },
  { key: "encryptedUrlPreviews", section: "media", group: "Link previews", label: "In encrypted rooms", hint: "The server sees the links it previews.", control: toggle },

  { key: "notificationPreview", section: "notifications", group: "Desktop", label: "Show message text", control: toggle },
  { key: "notificationSound", section: "notifications", group: "Desktop", label: "Sound", control: choice(["ping", "Ping"], ["pop", "Pop"], ["chime", "Chime"], ["none", "None"]) },
  { key: "soundVolume", section: "notifications", group: "Desktop", label: "Volume", control: { kind: "range", min: 0, max: 1, step: 0.05, format: percent } },

  { key: "sendReadReceipts", section: "privacy", group: "Activity", label: "Send read receipts", hint: "Others see when you read their messages.", control: toggle },
  { key: "sendTyping", section: "privacy", group: "Activity", label: "Send typing notifications", control: toggle },

  { key: "developerMode", section: "advanced", group: "Developer", label: "Developer mode", hint: "Show devtools and Copy ID items in menus.", control: toggle },
  { key: "viewSource", section: "advanced", group: "Developer", label: "View source", hint: "Add View source to message menus.", control: toggle },
  { key: "showHiddenEvents", section: "advanced", group: "Developer", label: "Show hidden events", control: toggle },
];

const klipyStorage = "mattress.klipyKey";

function Mirrors() {
  let source!: HTMLInputElement;
  let target!: HTMLInputElement;
  const [error, setError] = createSignal("");
  const add = () => {
    const site = domain(source.value);
    const mirror = domain(target.value);
    if (!site || !mirror) return setError("Enter two domain names without paths or ports.");
    if (site === mirror) return setError("Choose a different mirror domain.");
    if (settings.mirrorRules.some((rule) => rule.site === site)) return setError("Remove the existing rule for this site first.");
    setSetting("mirrorRules", [...settings.mirrorRules, { site, mirror }]);
    setError("");
    source.value = "";
    target.value = "";
    source.focus();
  };
  return (
    <Show when={settings.linkMirrors}>
      <For each={settings.mirrorRules}>
        {(rule) => (
          <div class="mirror-rule">
            <span>{rule.site}</span><ArrowRight size={16} /><span>{rule.mirror}</span>
            <button
              type="button"
              class="icon-button"
              aria-label={`Remove mirror for ${rule.site}`}
              onClick={() => {
                setSetting("mirrorRules", settings.mirrorRules.filter((item) => item.site !== rule.site));
                setError("");
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </For>
      <form class="mirror-rule" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <input class="input" ref={source} aria-label="Site domain" placeholder="Site domain" inputmode="url" spellcheck={false} required />
        <ArrowRight size={16} />
        <input class="input" ref={target} aria-label="Mirror domain" placeholder="Mirror domain" inputmode="url" spellcheck={false} required />
        <button type="submit" class="icon-button" aria-label="Add mirror" title="Add mirror"><Plus size={18} /></button>
      </form>
      <Show when={error()}><span class="field-error" role="alert">{error()}</span></Show>
    </Show>
  );
}

function KlipyKey() {
  const [key, setKey] = createSignal(localStorage.getItem(klipyStorage) ?? "");
  return (
    <div data-setting="klipyKey">
      <Field
        label="Klipy API key"
        value={key()}
        placeholder="Paste your key"
        disabled={!gifSearch()}
        onSave={async (next) => {
          if (next) localStorage.setItem(klipyStorage, next);
          else localStorage.removeItem(klipyStorage);
          setKey(next);
        }}
      />
    </div>
  );
}

const maxReactions = 6;

function Reactions() {
  const [editing, setEditing] = createSignal<number>();
  const choose = (anchor: HTMLElement, index: number) => {
    setEditing(index);
    openEmojiPicker({
      anchor,
      side: "bottom",
      onPick: (picked) => {
        const key = picked.kind === "unicode" ? picked.unicode : picked.url;
        const current = settings.quickReactions;
        const next = current.includes(key) ? current : index < current.length ? current.with(index, key) : [...current, key];
        setSetting("quickReactions", next);
        setEditing(undefined);
      },
    });
  };
  const remove = (index: number) =>
    setSetting(
      "quickReactions",
      settings.quickReactions.filter((_, position) => position !== index),
    );
  return (
    <div class="quick-reactions">
      <For each={settings.quickReactions}>
        {(key, index) => (
          <span class="quick-reaction">
            <button
              class="quick-reaction-pick"
              classList={{ editing: editing() === index() }}
              type="button"
              title="Change"
              aria-label={`Change quick reaction ${index() + 1}`}
              onClick={(event) => choose(event.currentTarget, index())}
            >
              <ReactionKey value={key} />
            </button>
            <Show when={settings.quickReactions.length > 1}>
              <button
                class="quick-reaction-remove"
                type="button"
                title="Remove"
                aria-label={`Remove quick reaction ${index() + 1}`}
                onClick={() => remove(index())}
              >
                <X size={10} strokeWidth={3} />
              </button>
            </Show>
          </span>
        )}
      </For>
      <Show when={settings.quickReactions.length < maxReactions}>
        <button
          class="quick-reaction-pick add"
          classList={{ editing: editing() === settings.quickReactions.length }}
          type="button"
          title="Add"
          aria-label="Add quick reaction"
          onClick={(event) => choose(event.currentTarget, settings.quickReactions.length)}
        >
          <Plus size={18} />
        </button>
      </Show>
    </div>
  );
}


function Setting(props: { entry: Entry }) {
  const value = () => settings[props.entry.key];
  const set = (next: unknown) => setSetting(props.entry.key, next as never);
  return (
    <div data-setting={props.entry.key}>
      <Switch>
        <Match when={props.entry.control.kind === "toggle"}>
          <Toggle label={props.entry.label} hint={props.entry.hint} checked={value() as boolean} onChange={set} />
        </Match>
        <Match when={props.entry.control.kind === "choice" && props.entry.control}>
          {(control) => {
            const options = () => (control() as Extract<Control, { kind: "choice" }>).options;
            const raw = (option: string) => options().find((entry) => String(entry.value) === option)?.value;
            return (
              <Row label={props.entry.label} hint={props.entry.hint}>
                <Segmented
                  label={props.entry.label}
                  value={String(value())}
                  options={options().map((option) => ({ value: String(option.value), label: option.label }))}
                  onChange={(option) => {
                    const next = raw(option);
                    set(option === "true" ? true : option === "false" ? false : next);
                    if (props.entry.key === "notificationSound") playSound();
                  }}
                />
              </Row>
            );
          }}
        </Match>
        <Match when={props.entry.control.kind === "range" && props.entry.control}>
          {(control) => {
            const range = () => control() as Extract<Control, { kind: "range" }>;
            return (
              <Row label={props.entry.label} hint={props.entry.hint}>
                <span class="range-value">{range().format(value() as number)}</span>
                <input
                  class="slider"
                  type="range"
                  min={range().min}
                  max={range().max}
                  step={range().step}
                  value={value() as number}
                  style={{ "--fill": `${(((value() as number) - range().min) / (range().max - range().min)) * 100}%` }}
                  aria-label={props.entry.label}
                  onInput={(event) => set(Number(event.currentTarget.value))}
                  onChange={() => props.entry.key === "soundVolume" && playSound()}
                />
              </Row>
            );
          }}
        </Match>
        <Match when={props.entry.control.kind === "reactions"}>
          <Row label={props.entry.label} hint={props.entry.hint}>
            <Reactions />
          </Row>
        </Match>
      </Switch>
      {props.entry.after?.()}
    </div>
  );
}

export function Entries(props: { section: string; group?: string }) {
  const inSection = (entry: Entry) => entry.section === props.section;
  const groups = () => [...new Set(entries.filter(inSection).map((entry) => entry.group))];
  const rows = (group: string) => entries.filter((entry) => inSection(entry) && entry.group === group);
  return (
    <Show
      when={props.group}
      fallback={
        <For each={groups()}>
          {(group) => (
            <Group title={group} anchor={`group:${group}`}>
              <For each={rows(group)}>{(entry) => <Setting entry={entry} />}</For>
            </Group>
          )}
        </For>
      }
    >
      {(group) => <For each={rows(group())}>{(entry) => <Setting entry={entry} />}</For>}
    </Show>
  );
}
