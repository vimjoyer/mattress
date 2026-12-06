import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Hash, LoaderCircle, Search, Server, Users } from "lucide-solid";
import { parseAddress, serverOf } from "./address";
import { Avatar } from "./Avatar";
import { errorText } from "./controls";
import { publicRooms, type PublicRoom } from "./matrix/actions";
import { joinAddress, state } from "./matrix/client";
import { session } from "./matrix/session";
import { Modal } from "./Modal";
import { goToRoom, setSpaceId } from "./nav";
import { EmojiText } from "./Twemoji";
import "./Rooms.css";

const [exploring, setExploring] = createSignal(false);

export const openExplore = () => setExploring(true);

const nameOf = (room: PublicRoom) => room.name || room.canonical_alias || room.room_id;

const count = new Intl.NumberFormat(undefined, { notation: "compact" });

function JoinButton(props: { target: string; via: string[]; roomId?: string; space?: boolean; onDone: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const joined = () => !!props.roomId && !!state.rooms[props.roomId] && !state.rooms[props.roomId]!.invite;
  const open = (roomId: string) => {
    props.onDone();
    if (props.space) setSpaceId(roomId);
    else goToRoom(roomId);
  };
  const join = () => {
    if (joined()) return open(props.roomId!);
    setBusy(true);
    setError(undefined);
    joinAddress(props.target, props.via).then(open, (failure) => {
      setBusy(false);
      setError(errorText(failure));
    });
  };
  return (
    <button
      type="button"
      class="button explore-join"
      classList={{ primary: !joined() }}
      disabled={busy()}
      title={error()}
      onClick={join}
    >
      <Show when={busy()}>
        <LoaderCircle size={16} class="spin" />
      </Show>
      {joined() ? "Open" : error() ? "Retry" : "Join"}
    </button>
  );
}

function Explorer(props: { close: () => void }) {
  const home = serverOf(session()?.userId ?? "");
  const [query, setQuery] = createSignal("");
  const [term, setTerm] = createSignal("");
  const [server, setServer] = createSignal("");
  const [rooms, setRooms] = createSignal<PublicRoom[]>([]);
  const [next, setNext] = createSignal<string>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  const address = () => parseAddress(query());
  const target = () => server().trim() || undefined;

  const load = (since?: string) => {
    const current = ++generation;
    setLoading(true);
    setError(undefined);
    publicRooms(target(), term(), since).then(
      (page) => {
        if (current !== generation) return;
        setRooms((existing) => (since ? [...existing, ...page.chunk] : page.chunk));
        setNext(page.next_batch);
        setLoading(false);
      },
      (failure) => {
        if (current !== generation) return;
        if (!since) setRooms([]);
        setError(errorText(failure));
        setLoading(false);
      },
    );
  };

  createEffect(on([term, target], () => load()));

  const more = (event: Event) => {
    const list = event.currentTarget as HTMLElement;
    if (!loading() && next() && list.scrollHeight - list.scrollTop - list.clientHeight < 400) load(next());
  };

  return (
    <Modal title="Explore rooms" class="explore" onClose={props.close}>
      <div class="explore-body">
        <div class="explore-tools">
          <label class="explore-search">
            <Search size={18} />
            <input
              ref={(element) => requestAnimationFrame(() => element.focus())}
              value={query()}
              placeholder="Search rooms, or paste an address"
              aria-label="Search rooms"
              onInput={(event) => {
                const value = event.currentTarget.value;
                setQuery(value);
                clearTimeout(timer);
                timer = setTimeout(() => setTerm(parseAddress(value) ? "" : value.trim()), 300);
              }}
            />
          </label>
          <label class="explore-server" title="Server">
            <Server size={16} />
            <input
              value={server()}
              placeholder={home}
              aria-label="Server"
              onChange={(event) => setServer(event.currentTarget.value.trim())}
            />
          </label>
        </div>
        <div class="explore-list" onScroll={more}>
          <Show when={address()}>
            {(found) => (
              <div class="explore-row">
                <span class="explore-icon">
                  <Hash size={20} />
                </span>
                <span class="explore-text">
                  <span class="explore-name">{found().target}</span>
                  <span class="explore-topic">Join by address</span>
                </span>
                <JoinButton target={found().target} via={found().via} onDone={props.close} />
              </div>
            )}
          </Show>
          <For each={address() ? [] : rooms()}>
            {(room) => (
              <div class="explore-row">
                <Avatar id={room.room_id} name={nameOf(room)} mxc={room.avatar_url} size={40} square />
                <span class="explore-text">
                  <span class="explore-name">
                    <EmojiText text={nameOf(room)} />
                    <Show when={room.name && room.canonical_alias}>
                      <span class="explore-alias">{room.canonical_alias}</span>
                    </Show>
                  </span>
                  <Show when={room.topic}>
                    <span class="explore-topic" title={room.topic}>
                      {room.topic}
                    </span>
                  </Show>
                </span>
                <span class="explore-members" title={`${room.num_joined_members} members`}>
                  <Users size={14} />
                  {count.format(room.num_joined_members)}
                </span>
                <JoinButton
                  target={room.canonical_alias ?? room.room_id}
                  via={target() ? [target()!] : []}
                  roomId={room.room_id}
                  space={room.room_type === "m.space"}
                  onDone={props.close}
                />
              </div>
            )}
          </For>
          <Show when={loading() && !address()}>
            <div class="explore-status">
              <LoaderCircle size={20} class="spin" />
            </div>
          </Show>
          <Show when={!loading() && !rooms().length && !address()}>
            <p class="explore-status">{error() ?? (term() ? "No rooms match" : "This server lists no public rooms")}</p>
          </Show>
        </div>
      </div>
    </Modal>
  );
}

export function ExploreHost() {
  return (
    <Show when={exploring()}>
      <Explorer close={() => setExploring(false)} />
    </Show>
  );
}
