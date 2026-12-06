import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import { Check, Link, LoaderCircle, UserPlus, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { permalink } from "./complete";
import { failed } from "./controls";
import { showDialog } from "./dialog";
import { invite, searchUsers, type DirectoryUser } from "./matrix/actions";
import { joinedMembers, sortedRooms, state } from "./matrix/client";
import { session } from "./matrix/session";
import { messageUser } from "./Profile";
import { EmojiText } from "./Twemoji";
import "./Rooms.css";

const userId = /^@[^:\s]+:\S+$/;

const localpart = (id: string) => id.replace(/^@/, "").split(":")[0] ?? id;

const nameOf = (user: DirectoryUser) => user.display_name || localpart(user.user_id);

function recentPeople(): DirectoryUser[] {
  const me = session()?.userId;
  return sortedRooms()
    .filter((room) => room.dmUser && room.dmUser !== me && !room.invite)
    .map((room) => ({ user_id: room.dmUser!, display_name: room.name, avatar_url: room.avatar }));
}

function Picker(props: { roomId?: string; close: () => void }) {
  const [query, setQuery] = createSignal("");
  const [debounced, setDebounced] = createSignal("");
  const [picked, setPicked] = createSignal<DirectoryUser[]>([]);
  const [opening, setOpening] = createSignal<string>();
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let input!: HTMLInputElement;
  const [found] = createResource(debounced, (term) => (term ? searchUsers(term).catch(() => []) : []));
  const present = createMemo(() => new Set(props.roomId ? joinedMembers(props.roomId).map(([id]) => id) : []));
  const results = createMemo(() => {
    const term = query().trim();
    const me = session()?.userId;
    const listed = term ? (found.latest ?? []) : recentPeople();
    const typed: DirectoryUser[] = userId.test(term) && !listed.some((user) => user.user_id === term) ? [{ user_id: term }] : [];
    return [...typed, ...listed].filter((user) => user.user_id !== me).slice(0, 12);
  });
  const isPicked = (id: string) => picked().some((user) => user.user_id === id);

  const choose = (user: DirectoryUser) => {
    if (!props.roomId) {
      setOpening(user.user_id);
      void messageUser(user.user_id).then(props.close, failed("Couldn't start the chat"));
      return;
    }
    if (present().has(user.user_id)) return;
    setPicked((current) =>
      isPicked(user.user_id) ? current.filter((other) => other.user_id !== user.user_id) : [...current, user],
    );
    setQuery("");
    setDebounced("");
    input.focus();
  };

  const send = () => {
    const roomId = props.roomId!;
    const users = picked();
    props.close();
    void Promise.all(users.map((user) => invite(roomId, user.user_id))).catch(failed("Couldn't send every invite"));
  };

  const room = () => (props.roomId ? state.rooms[props.roomId] : undefined);

  return (
    <div class="people">
      <header class="dialog-header">
        <h2>
          <Show when={room()} fallback="Start a chat">
            {(current) => (
              <>
                Invite to <EmojiText text={current().name} />
              </>
            )}
          </Show>
        </h2>
        <button type="button" class="icon-button" aria-label="Close" onClick={props.close}>
          <X size={18} />
        </button>
      </header>
      <div class="dialog-body people-body">
        <label class="people-search">
          <For each={picked()}>
            {(user) => (
              <button type="button" class="people-chip" onClick={() => choose(user)} title="Remove">
                <Avatar id={user.user_id} name={nameOf(user)} mxc={user.avatar_url} size={20} />
                <EmojiText text={nameOf(user)} />
                <X size={14} />
              </button>
            )}
          </For>
          <input
            ref={input}
            data-autofocus
            value={query()}
            placeholder={picked().length ? "" : "Name or @user:server"}
            aria-label="Search people"
            onInput={(event) => {
              const value = event.currentTarget.value;
              setQuery(value);
              clearTimeout(timer);
              timer = setTimeout(() => setDebounced(value.trim()), 250);
            }}
            onKeyDown={(event) => {
              if (event.key === "Backspace" && !query() && picked().length) setPicked((current) => current.slice(0, -1));
              if (event.key === "Enter" && results()[0]) {
                event.preventDefault();
                choose(results()[0]!);
              }
            }}
          />
        </label>
        <Show when={!query().trim() && results().length}>
          <h3 class="people-heading">Recent</h3>
        </Show>
        <div class="people-list" role="listbox" aria-multiselectable={!!props.roomId}>
          <For
            each={results()}
            fallback={
              <p class="people-empty">
                {query().trim() ? (found.loading ? "Searching" : "Nobody found") : "Search for people by name or ID"}
              </p>
            }
          >
            {(user) => (
              <button
                type="button"
                role="option"
                class="people-row"
                aria-selected={isPicked(user.user_id)}
                disabled={present().has(user.user_id)}
                onClick={() => choose(user)}
              >
                <Avatar id={user.user_id} name={nameOf(user)} mxc={user.avatar_url} size={32} />
                <span class="people-names">
                  <span class="people-name">
                    <EmojiText text={nameOf(user)} />
                  </span>
                  <span class="people-id">{present().has(user.user_id) ? "Already in the room" : user.user_id}</span>
                </span>
                <Show when={props.roomId}>
                  <span class="people-check" classList={{ on: isPicked(user.user_id) }}>
                    <Check size={14} />
                  </span>
                </Show>
                <Show when={opening() === user.user_id}>
                  <LoaderCircle size={18} class="spin" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </div>
      <Show when={props.roomId}>
        <footer class="dialog-actions">
          <button
            type="button"
            class="button people-link"
            onClick={() =>
              void navigator.clipboard.writeText(permalink(room()?.alias ?? props.roomId!)).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              })
            }
          >
            <Show when={copied()} fallback={<Link size={16} />}>
              <Check size={16} />
            </Show>
            {copied() ? "Copied" : "Copy link"}
          </button>
          <button type="button" class="button" onClick={props.close}>
            Cancel
          </button>
          <button type="button" class="button primary" disabled={!picked().length} onClick={send}>
            <UserPlus size={17} />
            Invite
          </button>
        </footer>
      </Show>
    </div>
  );
}

export const openInvite = (roomId: string) =>
  showDialog((close) => <Picker roomId={roomId} close={close} />, "Invite people");

export const openStartChat = () => showDialog((close) => <Picker close={close} />, "Start a chat");
