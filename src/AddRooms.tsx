import { createMemo, createSignal, For, Show } from "solid-js";
import { Check, ListPlus, LoaderCircle, X } from "lucide-solid";
import { serverOf } from "./address";
import { Avatar } from "./Avatar";
import { errorText } from "./controls";
import { showDialog } from "./dialog";
import { fuzzy } from "./fuzzy";
import { setRoomState } from "./matrix/actions";
import { sortedRooms, state } from "./matrix/client";
import { session } from "./matrix/session";
import { canSendState } from "./matrix/permissions";
import { spaceContents } from "./Sidebar";
import { EmojiText } from "./Twemoji";
import "./Rooms.css";

function Picker(props: { spaceId: string; close: () => void }) {
  const [query, setQuery] = createSignal("");
  const [picked, setPicked] = createSignal<string[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const me = session()?.userId ?? "";
  const space = () => state.rooms[props.spaceId];
  const candidates = createMemo(() => {
    const inside = spaceContents(props.spaceId);
    return sortedRooms().filter(
      (room) => !room.space && !room.dm && !room.invite && !room.replacement && !inside.has(room.id),
    );
  });
  const results = createMemo(() => candidates().filter((room) => fuzzy(room.name, query().trim())));
  const isPicked = (id: string) => picked().includes(id);

  const toggle = (id: string) =>
    setPicked((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));

  const add = async () => {
    const via = [serverOf(me)];
    setBusy(true);
    setError(undefined);
    try {
      await Promise.all(
        picked().map(async (id) => {
          await setRoomState(props.spaceId, "m.space.child", { via }, id);
          if (canSendState(state.rooms[id], me, "m.space.parent"))
            await setRoomState(id, "m.space.parent", { via }, props.spaceId);
        }),
      );
      props.close();
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  return (
    <div class="people">
      <header class="dialog-header">
        <h2>
          Add rooms to <EmojiText text={space()?.name ?? ""} />
        </h2>
        <button type="button" class="icon-button" aria-label="Close" onClick={props.close}>
          <X size={18} />
        </button>
      </header>
      <div class="dialog-body people-body">
        <label class="people-search">
          <input
            data-autofocus
            value={query()}
            placeholder="Search rooms"
            aria-label="Search rooms"
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !results()[0]) return;
              event.preventDefault();
              toggle(results()[0]!.id);
            }}
          />
        </label>
        <div class="people-list" role="listbox" aria-multiselectable>
          <For
            each={results()}
            fallback={<p class="people-empty">{query().trim() ? "No rooms found" : "No other rooms to add"}</p>}
          >
            {(room) => (
              <button
                type="button"
                role="option"
                class="people-row"
                aria-selected={isPicked(room.id)}
                onClick={() => toggle(room.id)}
              >
                <Avatar id={room.id} name={room.name} mxc={room.avatar} size={32} square />
                <span class="people-names">
                  <span class="people-name">
                    <EmojiText text={room.name} />
                  </span>
                  <Show when={room.alias}>
                    <span class="people-id">{room.alias}</span>
                  </Show>
                </span>
                <span class="people-check" classList={{ on: isPicked(room.id) }}>
                  <Check size={14} />
                </span>
              </button>
            )}
          </For>
        </div>
        <Show when={error()}>
          <p class="create-error">{error()}</p>
        </Show>
      </div>
      <footer class="dialog-actions">
        <button type="button" class="button" onClick={props.close}>
          Cancel
        </button>
        <button type="button" class="button primary" disabled={!picked().length || busy()} onClick={add}>
          <Show when={busy()} fallback={<ListPlus size={17} />}>
            <LoaderCircle size={17} class="spin" />
          </Show>
          {picked().length ? `Add ${picked().length} ${picked().length === 1 ? "room" : "rooms"}` : "Add"}
        </button>
      </footer>
    </div>
  );
}

export const openAddRooms = (spaceId: string) =>
  showDialog((close) => <Picker spaceId={spaceId} close={close} />, "Add existing rooms");
