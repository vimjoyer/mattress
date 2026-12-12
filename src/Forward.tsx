import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { Check, Forward, Lock, Search, TriangleAlert } from "lucide-solid";
import { Avatar } from "./Avatar";
import { useSaving } from "./controls";
import { DialogHeader, showDialog } from "./dialog";
import { sendMessage, sortedRooms, state, uploadFile } from "./matrix/client";
import { destination, forwardContent } from "./matrix/forward";
import { mediaUrl, sourceOf } from "./matrix/media";
import { session } from "./matrix/session";
import type { Room, TimelineEvent } from "./matrix/types";
import { goToRoom } from "./nav";
import "./Forward.css";

const address = (room: Room) => room.dmUser ?? room.alias ?? room.id;

export function showForward(
  roomId: string,
  event: TimelineEvent,
  content: TimelineEvent["content"],
  preview: string,
  deleted: () => boolean,
) {
  const copy = forwardContent(event, structuredClone(unwrap(content)));
  const account = session();
  if (!copy || !account) return;
  const privateSource = !!(state.rooms[roomId]?.encrypted || content.file);
  const title = "Forward message";
  showDialog((close) => {
    const [query, setQuery] = createSignal("");
    const [selected, select] = createSignal<string>();
    const saving = useSaving();
    const busy = () => saving.status() === "saving";
    const rooms = createMemo(() => sortedRooms().filter((room) => destination(room, account.userId, roomId)));
    const target = () => rooms().find((room) => room.id === selected());
    const matches = createMemo(() => {
      const needle = query().trim().toLowerCase();
      return rooms().filter((room) => [room.name, address(room), room.id].some((part) => part.toLowerCase().includes(needle)));
    });
    const warn = () => privateSource && !target()?.encrypted;
    let closed = false;
    onCleanup(() => {
      closed = true;
    });
    const send = async () => {
      const room = target();
      if (!room || busy()) return;
      const encrypted = room.encrypted;
      const sent = await saving.run(async () => {
        let file: File | undefined;
        if (copy.attachment) {
          const source = sourceOf(content);
          const url = source && await mediaUrl(source);
          if (!url) throw new Error("Could not download the attachment.");
          const blob = await fetch(url).then((response) => response.blob());
          file = new File([blob], String(copy.message.filename || copy.message.body), { type: blob.type });
        }
        if (closed) return;
        if (session()?.userId !== account.userId || target()?.id !== room.id || target()?.encrypted !== encrypted || deleted())
          throw new Error("This message can no longer be forwarded.");
        if (file) uploadFile(room.id, file, copy.message);
        else sendMessage(room.id, copy.message);
      });
      if (sent && !closed) {
        close();
        goToRoom(room.id);
      }
    };
    return (
      <>
        <DialogHeader title={title} close={close} />
        <div class="dialog-body forward-body">
          <p class="dialog-preview">
            {copy.attachment ? String(copy.message.filename || copy.message.body || preview) : preview}
          </p>
          <Show when={!deleted()} fallback={<span>Message deleted</span>}>
            <Show when={target()} fallback={
              <>
                <label class="switcher-search">
                  <Search size={18} />
                  <input data-autofocus type="search" placeholder="Search rooms and people" aria-label="Search rooms and people"
                    value={query()} onInput={(input) => setQuery(input.currentTarget.value)} />
                </label>
                <div class="forward-rooms">
                  <For each={matches()} fallback={<span>No matching rooms</span>}>
                    {(room) => <RoomButton room={room} onClick={() => select(room.id)} />}
                  </For>
                </div>
              </>
            }>
              {(room) => (
                <>
                  <RoomButton room={room()} selected disabled={busy()} onClick={() => select(undefined)} />
                  <Show when={warn()}>
                    <div class="forward-warning" role="alert">
                      <TriangleAlert size={18} />This message will be sent without encryption.
                    </div>
                  </Show>
                </>
              )}
            </Show>
            <Show when={saving.error()}>{(error) => <span role="alert">{error()}</span>}</Show>
          </Show>
        </div>
        <Show when={target() && !deleted()}>
          <footer class="dialog-actions">
            <button type="button" class="button" disabled={busy()} onClick={() => select(undefined)}>Back</button>
            <button type="button" class="button" classList={{ danger: !!warn(), primary: !warn() }} disabled={busy()} onClick={send}>
              <Forward size={16} />
              {busy() ? "Preparing…" : warn() ? "Forward unencrypted" : "Forward"}
            </button>
          </footer>
        </Show>
      </>
    );
  }, title);
}

function RoomButton(props: { room: Room; selected?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" class="switcher-item forward-room" classList={{ active: props.selected }} disabled={props.disabled} onClick={props.onClick}>
      <Avatar id={props.room.dmUser ?? props.room.id} name={props.room.name} mxc={props.room.avatar} size={32} square={!props.room.dm} />
      <span class="switcher-text">
        <span class="switcher-name">{props.room.name}</span>
        <span class="switcher-context">{address(props.room)}</span>
      </span>
      <Show when={props.room.encrypted}><Lock size={15} aria-label="Encrypted" /></Show>
      <Show when={props.selected}><Check size={17} /></Show>
    </button>
  );
}
