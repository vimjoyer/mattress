import { createMemo, createSignal, For, Show } from "solid-js";
import { Camera, Lock, Plus, Star, Trash2, UserCheck } from "lucide-solid";
import { Avatar } from "../Avatar";
import {
  ask,
  cached,
  errorText,
  Field,
  Group,
  Row,
  SaveState,
  Segmented,
  Selectable,
  Toggle,
  useOptimistic,
  useSaving,
} from "../controls";
import {
  addAlias,
  localAliases,
  pushRules,
  removeAlias,
  roomDirectory,
  roomLevel,
  roomStateEvents,
  setRoomDirectory,
  setRoomLevel,
  setRoomState,
  unban,
  upload,
} from "../matrix/actions";
import { memberOf, state } from "../matrix/client";
import { session } from "../matrix/session";
import type { RawEvent } from "../matrix/types";
import { roomLevels } from "./Notifications";

type Content = Record<string, any>;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

function useRoomState(roomId: string) {
  const [events, { mutate }] = cached(`state:${roomId}`, () => roomStateEvents(roomId));
  const get = (type: string, key = ""): Content | undefined =>
    events()?.find((event) => event.type === type && (event.state_key ?? "") === key)?.content;
  const set = async (type: string, content: Content, key = "") => {
    const previous = events();
    const next: RawEvent = { type, state_key: key, sender: session()?.userId ?? "", content };
    mutate((list) => [
      ...(list ?? []).filter((event) => !(event.type === type && (event.state_key ?? "") === key)),
      next,
    ]);
    try {
      await setRoomState(roomId, type, content, key);
    } catch (failure) {
      mutate(previous);
      throw failure;
    }
  };
  const powers = () => get("m.room.power_levels") ?? {};
  const creators = createMemo(() => {
    const create = events()?.find((event) => event.type === "m.room.create");
    const version = String(create?.content.room_version ?? "1");
    if (!(Number(version) >= 12)) return [];
    return [create!.sender, ...((create!.content.additional_creators as string[] | undefined) ?? [])];
  });
  const levelOf = (userId: string) =>
    creators().includes(userId) ? Infinity : (powers().users?.[userId] ?? powers().users_default ?? 0);
  const myLevel = () => levelOf(session()?.userId ?? "");
  const can = (type: string) => myLevel() >= (powers().events?.[type] ?? powers().state_default ?? 50);
  return { events, get, set, powers, creators, myLevel, can };
}

function RoomAvatar(props: { roomId: string; room: ReturnType<typeof useRoomState> }) {
  const saving = useSaving();
  const room = () => state.rooms[props.roomId];
  let picker!: HTMLInputElement;
  const pick = () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (file) void saving.run(async () => props.room.set("m.room.avatar", { url: await upload(file) }));
  };
  return (
    <>
      <button
        class="avatar-picker"
        onClick={() => picker.click()}
        disabled={!props.room.can("m.room.avatar")}
        aria-label="Change room avatar"
        title="Change room avatar"
      >
        <Avatar
          id={props.roomId}
          name={room()?.name ?? ""}
          mxc={props.room.get("m.room.avatar")?.url ?? room()?.avatar}
          size={88}
          square={!room()?.dm}
        />
        <span class="avatar-picker-overlay" classList={{ busy: saving.status() === "saving" }}>
          <Camera size={22} />
        </span>
      </button>
      <input ref={picker} type="file" accept="image/*" hidden onChange={pick} />
    </>
  );
}

function Addresses(props: { roomId: string; room: ReturnType<typeof useRoomState> }) {
  const [aliases, { mutate }] = cached(`aliases:${props.roomId}`, () => localAliases(props.roomId));
  const [error, setError] = createSignal<string>();
  const server = () => session()?.userId.split(":").slice(1).join(":") ?? "";
  const main = () => props.room.get("m.room.canonical_alias")?.alias as string | undefined;
  const all = createMemo(() => [...new Set([...(main() ? [main()!] : []), ...(aliases() ?? [])])]);
  let input!: HTMLInputElement;

  const run = (task: Promise<unknown>, rollback: () => void) =>
    task.then(() => setError(undefined)).catch((failure) => {
      rollback();
      setError(errorText(failure));
    });

  const setMain = (alias: string | undefined) => {
    const content = { ...props.room.get("m.room.canonical_alias") };
    if (alias) content.alias = alias;
    else delete content.alias;
    void run(props.room.set("m.room.canonical_alias", content), () => {});
  };

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const name = input.value.trim().replace(/^#/, "").split(":")[0];
    if (!name) return;
    const alias = `#${name}:${server()}`;
    input.value = "";
    const previous = aliases();
    mutate([...(previous ?? []), alias]);
    void run(
      addAlias(props.roomId, alias).then(() => !main() && setMain(alias)),
      () => mutate(previous),
    );
  };

  const remove = (alias: string) => {
    const previous = aliases();
    mutate((previous ?? []).filter((entry) => entry !== alias));
    if (main() === alias) setMain(undefined);
    void run(removeAlias(alias), () => mutate(previous));
  };

  return (
    <Group title="Addresses" hint="People can join with an address.">
      <For each={all()}>
        {(alias) => (
          <div class="list-row">
            <span class="list-main selectable">{alias}</span>
            <Show
              when={main() === alias}
              fallback={
                <button class="icon-button" onClick={() => setMain(alias)} aria-label="Make main address" title="Make main address">
                  <Star size={16} />
                </button>
              }
            >
              <span class="pill">Main</span>
            </Show>
            <button class="icon-button" onClick={() => remove(alias)} aria-label={`Remove ${alias}`} title="Remove">
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </For>
      <form class="inline-form" onSubmit={add}>
        <span class="input-affix">
          <span>#</span>
          <input ref={input} class="input" placeholder="room-name" />
          <span>:{server()}</span>
        </span>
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

export function RoomGeneral(props: { roomId: string }) {
  const room = useRoomState(props.roomId);
  const [directory] = cached(`directory:${props.roomId}`, () => roomDirectory(props.roomId));
  const published = useOptimistic(() => directory() === "public");
  return (
    <>
      <div class="account-card">
        <RoomAvatar roomId={props.roomId} room={room} />
        <div class="profile-fields">
          <Field
            label="Name"
            value={room.get("m.room.name")?.name ?? state.rooms[props.roomId]?.name ?? ""}
            disabled={!room.can("m.room.name")}
            onSave={(name) => room.set("m.room.name", { name })}
          />
          <Field
            label="Topic"
            multiline
            value={room.get("m.room.topic")?.topic ?? state.rooms[props.roomId]?.topic ?? ""}
            disabled={!room.can("m.room.topic")}
            onSave={(topic) => room.set("m.room.topic", { topic })}
          />
        </div>
      </div>
      <Addresses roomId={props.roomId} room={room} />
      <Group>
        <Toggle
          label="Show in room directory"
          hint={published.saving.error() ?? "Anyone on the server can find this room."}
          checked={published.value()}
          onChange={(value) => published.set(value, () => setRoomDirectory(props.roomId, value ? "public" : "private"))}
        />
        <Row label="Room ID">
          <Selectable text={props.roomId} mono label="Copy room ID" />
        </Row>
      </Group>
    </>
  );
}

const joinRules = [
  { value: "invite", label: "Invite only" },
  { value: "knock", label: "Ask to join" },
  { value: "public", label: "Public" },
];

const historyOptions = [
  { value: "world_readable", label: "Anyone" },
  { value: "shared", label: "Members" },
  { value: "invited", label: "Since invited" },
  { value: "joined", label: "Since joined" },
];

function StateChoice(props: {
  room: ReturnType<typeof useRoomState>;
  type: string;
  field: string;
  label: string;
  hint?: string;
  fallback: string;
  options: { value: string; label: string }[];
}) {
  const choice = useOptimistic(() => (props.room.get(props.type)?.[props.field] as string | undefined) ?? props.fallback);
  return (
    <Row label={props.label} hint={choice.saving.error() ?? props.hint}>
      <SaveState status={choice.saving.status()} />
      <Segmented
        label={props.label}
        value={choice.value()}
        options={props.options}
        onChange={(value) =>
          props.room.can(props.type) &&
          choice.set(value, () => props.room.set(props.type, { ...props.room.get(props.type), [props.field]: value }))
        }
      />
    </Row>
  );
}

export function RoomSecurity(props: { roomId: string }) {
  const room = useRoomState(props.roomId);
  const encrypted = () => !!room.get("m.room.encryption") || !!state.rooms[props.roomId]?.encrypted;
  const [error, setError] = createSignal<string>();
  const encrypt = async () => {
    const confirmed = await ask({
      title: "Turn on encryption?",
      message: "You cannot turn it off later. Bots and bridges may stop working.",
      confirm: "Turn on",
      icon: Lock,
    });
    if (confirmed === undefined) return;
    await room.set("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" }).catch((failure) => setError(errorText(failure)));
  };
  return (
    <>
      <Group>
        <StateChoice room={room} type="m.room.join_rules" field="join_rule" label="Who can join" fallback="invite" options={joinRules} />
        <StateChoice
          room={room}
          type="m.room.history_visibility"
          field="history_visibility"
          label="Who can read history"
          fallback="shared"
          options={historyOptions}
        />
      </Group>
      <Group title="Encryption">
        <Show
          when={encrypted()}
          fallback={
            <Toggle
              label="Encrypt messages"
              hint={error() ?? "Only members can read messages."}
              checked={false}
              onChange={(value) => value && void encrypt()}
            />
          }
        >
          <Row label="Messages are encrypted" hint="Encryption cannot be turned off.">
            <Lock size={18} class="row-icon" />
          </Row>
        </Show>
      </Group>
    </>
  );
}

const roles = [
  { value: 0, label: "Member" },
  { value: 50, label: "Moderator" },
  { value: 100, label: "Admin" },
];

function LevelSelect(props: { value: number; disabled?: boolean; label: string; onChange: (value: number) => void }) {
  const options = () =>
    roles.some((role) => role.value === props.value) ? roles : [...roles, { value: props.value, label: `Custom (${props.value})` }];
  return (
    <select
      class="select"
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={(event) => props.onChange(Number(event.currentTarget.value))}
    >
      <For each={options()}>{(option) => <option value={option.value}>{option.label}</option>}</For>
    </select>
  );
}

const permissions: { label: string; path: [string] | [string, string] }[] = [
  { label: "Send messages", path: ["events_default"] },
  { label: "Invite people", path: ["invite"] },
  { label: "Remove people", path: ["kick"] },
  { label: "Ban people", path: ["ban"] },
  { label: "Delete messages from others", path: ["redact"] },
  { label: "Notify everyone with @room", path: ["notifications", "room"] },
  { label: "Change name", path: ["events", "m.room.name"] },
  { label: "Change topic", path: ["events", "m.room.topic"] },
  { label: "Change avatar", path: ["events", "m.room.avatar"] },
  { label: "Change permissions", path: ["events", "m.room.power_levels"] },
  { label: "Change other settings", path: ["state_default"] },
];

const defaultLevels: Record<string, number> = { events_default: 0, invite: 0, state_default: 50, kick: 50, ban: 50, redact: 50 };

export function RoomRoles(props: { roomId: string }) {
  const room = useRoomState(props.roomId);
  const saving = useSaving();
  const editable = () => room.can("m.room.power_levels");
  const levelAt = (path: string[]) => {
    const value = path.length === 2 ? room.powers()[path[0]!]?.[path[1]!] : room.powers()[path[0]!];
    return typeof value === "number" ? value : path[0] === "events" ? (room.powers().state_default ?? 50) : path[0] === "notifications" ? 50 : (defaultLevels[path[0]!] ?? 0);
  };
  const update = (path: string[], value: number) => {
    const content = structuredClone(room.powers());
    if (path.length === 2) content[path[0]!] = { ...content[path[0]!], [path[1]!]: value };
    else content[path[0]!] = value;
    void saving.run(() => room.set("m.room.power_levels", content));
  };
  const users = createMemo(() =>
    Object.entries((room.powers().users ?? {}) as Record<string, number>)
      .filter(([userId]) => !room.creators().includes(userId))
      .sort((a, b) => b[1] - a[1]),
  );
  let input!: HTMLInputElement;
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const userId = input.value.trim();
    if (!/^@[^:]+:.+$/.test(userId)) return;
    input.value = "";
    update(["users", userId], 50);
  };
  return (
    <>
      <Show when={saving.error() || saving.status() !== "idle"}>
        <p class="save-line">
          <SaveState status={saving.status()} />
          <span class="field-error">{saving.error()}</span>
        </p>
      </Show>
      <Group title="People">
        <For each={room.creators()}>
          {(userId) => (
            <div class="list-row">
              <Avatar id={userId} name={memberOf(props.roomId, userId).name ?? localpart(userId)} mxc={memberOf(props.roomId, userId).avatar} size={28} />
              <span class="list-main">
                {memberOf(props.roomId, userId).name ?? localpart(userId)}
                <span class="row-hint selectable"> {userId}</span>
              </span>
              <span class="pill">Owner</span>
            </div>
          )}
        </For>
        <For each={users()}>
          {([userId, level]) => (
            <div class="list-row">
              <Avatar id={userId} name={memberOf(props.roomId, userId).name ?? localpart(userId)} mxc={memberOf(props.roomId, userId).avatar} size={28} />
              <span class="list-main">
                {memberOf(props.roomId, userId).name ?? localpart(userId)}
                <span class="row-hint selectable"> {userId}</span>
              </span>
              <LevelSelect
                label={`Role of ${userId}`}
                value={level}
                disabled={!editable() || (level >= room.myLevel() && userId !== session()?.userId)}
                onChange={(value) => update(["users", userId], value)}
              />
            </div>
          )}
        </For>
        <Show when={editable()}>
          <form class="inline-form" onSubmit={add}>
            <input ref={input} class="input" placeholder="@someone:server.org" />
            <button class="button">
              <Plus size={16} />
              Make moderator
            </button>
          </form>
        </Show>
      </Group>
      <Group title="Permissions">
        <For each={permissions}>
          {(permission) => (
            <Row label={permission.label}>
              <LevelSelect
                label={permission.label}
                value={levelAt(permission.path)}
                disabled={!editable()}
                onChange={(value) => update(permission.path, value)}
              />
            </Row>
          )}
        </For>
      </Group>
    </>
  );
}

export function RoomNotifications(props: { roomId: string }) {
  const [rules, { refetch }] = cached("pushrules", pushRules);
  const level = useOptimistic(() => (rules() ? roomLevel(rules()!, props.roomId) : "default"));
  return (
    <Group>
      <Row label="Notify me about" hint={level.saving.error() ?? "Default follows your notification settings."}>
        <SaveState status={level.saving.status()} />
        <Segmented
          label="Room notifications"
          value={level.value()}
          options={roomLevels}
          onChange={(next) => level.set(next, () => setRoomLevel(props.roomId, next).then(refetch))}
        />
      </Row>
    </Group>
  );
}

export function RoomBans(props: { roomId: string }) {
  const room = useRoomState(props.roomId);
  const [error, setError] = createSignal<string>();
  const [lifted, setLifted] = createSignal<string[]>([]);
  const banned = createMemo(() =>
    (room.events() ?? []).filter(
      (event) =>
        event.type === "m.room.member" && event.content?.membership === "ban" && !lifted().includes(event.state_key!),
    ),
  );
  const lift = (event: RawEvent) => {
    const userId = event.state_key!;
    setError(undefined);
    setLifted((list) => [...list, userId]);
    unban(props.roomId, userId).catch((failure) => {
      setLifted((list) => list.filter((entry) => entry !== userId));
      setError(errorText(failure));
    });
  };
  return (
    <Group>
      <For each={banned()} fallback={<p class="hint">Nobody is banned.</p>}>
        {(event) => (
          <div class="list-row">
            <Avatar id={event.state_key!} name={localpart(event.state_key!)} size={28} />
            <span class="list-main">
              <span class="selectable">{event.state_key}</span>
              <Show when={event.content?.reason}>
                <span class="row-hint"> {event.content.reason}</span>
              </Show>
            </span>
            <button class="button" disabled={room.myLevel() < (room.powers().ban ?? 50)} onClick={() => lift(event)}>
              <UserCheck size={16} />
              Unban
            </button>
          </div>
        )}
      </For>
      <Show when={error()}>
        <span class="field-error">{error()}</span>
      </Show>
    </Group>
  );
}
