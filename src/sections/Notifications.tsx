import { createMemo, createSignal, For, Show } from "solid-js";
import { Plus, X } from "lucide-solid";
import { Avatar } from "../Avatar";
import { cached, errorText, Group, Row, SaveState, Segmented, SkeletonRows, Toggle, useOptimistic } from "../controls";
import {
  addKeyword,
  findRule,
  levelOf,
  pushRules,
  removeKeyword,
  roomLevel,
  setLevel,
  setRoomLevel,
  type Level,
  type RoomLevel,
  type Ruleset,
} from "../matrix/actions";
import { state } from "../matrix/client";
import { desktopNotifications, setSetting } from "../settings";
import { Entries } from "./registry";

const levels: { value: Level; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "on", label: "On" },
  { value: "noisy", label: "Noisy" },
];

export const roomLevels: { value: RoomLevel; label: string }[] = [
  { value: "default", label: "Default" },
  { value: "all", label: "All messages" },
  { value: "mentions", label: "Mentions" },
  { value: "mute", label: "Mute" },
];

const categories = [
  { label: "Group chats", hint: "New messages in rooms", rules: [".m.rule.message", ".m.rule.encrypted"] },
  {
    label: "Direct messages",
    rules: [".m.rule.room_one_to_one", ".m.rule.encrypted_room_one_to_one"],
  },
  {
    label: "Mentions",
    hint: "Your name or user ID",
    highlight: true,
    rules: [".m.rule.is_user_mention", ".m.rule.contains_display_name", ".m.rule.contains_user_name"],
  },
  { label: "@room", hint: "Messages that notify the whole room", highlight: true, rules: [".m.rule.is_room_mention", ".m.rule.roomnotif"] },
  { label: "Invites", rules: [".m.rule.invite_for_me"] },
];

function Category(props: { rules: Ruleset; category: (typeof categories)[number]; onChange: () => void }) {
  const found = () => props.category.rules.map((id) => findRule(props.rules, id)).filter((entry) => entry !== undefined);
  const level = useOptimistic((): Level => {
    const first = found()[0]?.rule;
    return first ? levelOf(first) : "off";
  });
  const change = (next: Level) =>
    level.set(next, () =>
      Promise.all(found().map(({ kind, rule }) => setLevel(kind, rule!, next, props.category.highlight ?? false))),
    );
  return (
    <Show when={found().length}>
      <Row label={props.category.label} hint={level.saving.error() ?? props.category.hint}>
        <SaveState status={level.saving.status()} />
        <Segmented label={props.category.label} value={level.value()} options={levels} onChange={change} />
      </Row>
    </Show>
  );
}

function Keywords(props: { rules: Ruleset; onChange: () => void }) {
  const [error, setError] = createSignal<string>();
  const keywords = createMemo(() => (props.rules.content ?? []).filter((rule) => !rule.default));
  let input!: HTMLInputElement;
  const run = (task: Promise<unknown>) =>
    task.then(() => setError(undefined)).catch((failure) => setError(errorText(failure))).finally(props.onChange);
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const keyword = input.value.trim();
    if (!keyword) return;
    input.value = "";
    void run(addKeyword(keyword, "on"));
  };
  return (
    <Group title="Keywords" anchor="keywords" hint="Get notified when a message contains these words.">
      <div class="keyword-chips">
        <For each={keywords()}>
          {(rule) => (
            <span class="keyword-chip">
              {rule.pattern ?? rule.rule_id}
              <button onClick={() => run(removeKeyword(rule.rule_id))} aria-label={`Remove ${rule.pattern}`}>
                <X size={14} />
              </button>
            </span>
          )}
        </For>
      </div>
      <form class="inline-form" onSubmit={add}>
        <input ref={input} class="input" placeholder="Add a keyword" />
        <button class="button">
          <Plus size={16} />
          Add
        </button>
      </form>
      <Show when={error()}>
        <span class="field-error">{error()}</span>
      </Show>
    </Group>
  );
}

export function RoomLevelRow(props: { roomId: string; rules: Ruleset; onChange: () => void }) {
  const level = useOptimistic(() => roomLevel(props.rules, props.roomId));
  const room = () => state.rooms[props.roomId];
  return (
    <div class="list-row">
      <Show when={room()} fallback={<span class="list-main selectable">{props.roomId}</span>}>
        {(current) => (
          <>
            <Avatar id={current().id} name={current().name} mxc={current().avatar} size={28} square={!current().dm} />
            <span class="list-main">{current().name}</span>
          </>
        )}
      </Show>
      <SaveState status={level.saving.status()} />
      <Segmented
        label="Room notifications"
        value={level.value()}
        options={roomLevels}
        onChange={(next) => level.set(next, () => setRoomLevel(props.roomId, next).then(props.onChange))}
      />
    </div>
  );
}

export function Notifications() {
  const [rules, { refetch }] = cached("pushrules", pushRules);
  const [permission, setPermission] = createSignal(typeof Notification === "undefined" ? "denied" : Notification.permission);
  const overrides = createMemo(() => {
    const current = rules();
    if (!current) return [];
    const ids = [...(current.override ?? []), ...(current.room ?? [])]
      .map((rule) => rule.rule_id)
      .filter((id) => id.startsWith("!"));
    return [...new Set(ids)].filter((id) => roomLevel(current, id) !== "default");
  });

  const toggleDesktop = async (enabled: boolean) => {
    if (enabled && Notification.permission === "default") setPermission(await Notification.requestPermission());
    setSetting("desktopNotifications", enabled && Notification.permission === "granted");
  };

  return (
    <>
      <Group title="Desktop" anchor="group:Desktop">
        <div data-setting="desktopNotifications">
          <Toggle
            label="Desktop notifications"
            hint={permission() === "denied" ? "Blocked by the browser. Allow notifications in site settings." : undefined}
            checked={desktopNotifications()}
            onChange={toggleDesktop}
          />
        </div>
        <Entries section="notifications" group="Desktop" />
      </Group>
      <Show
        when={rules()}
        fallback={
          <Show when={rules.error} fallback={<SkeletonRows count={5} />}>
            <p class="field-error">{errorText(rules.error)}</p>
          </Show>
        }
      >
        {(current) => (
          <>
            <Group title="Notify me about" anchor="pushrules">
              <For each={categories}>{(category) => <Category rules={current()} category={category} onChange={refetch} />}</For>
            </Group>
            <Keywords rules={current()} onChange={refetch} />
            <Show when={overrides().length}>
              <Group title="Rooms" anchor="roomlevels">
                <For each={overrides()}>{(roomId) => <RoomLevelRow roomId={roomId} rules={current()} onChange={refetch} />}</For>
              </Group>
            </Show>
          </>
        )}
      </Show>
    </>
  );
}
