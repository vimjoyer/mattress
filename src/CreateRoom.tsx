import { createSignal, For, Show } from "solid-js";
import { Globe, Hash, LoaderCircle, Lock, Plus, Volume2, X } from "lucide-solid";
import { serverOf } from "./address";
import { errorText } from "./controls";
import { showDialog } from "./dialog";
import { createRoom } from "./matrix/client";
import { session } from "./matrix/session";
import { goToRoom, setSpaceId } from "./nav";
import "./Rooms.css";

const slug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

const kinds = [
  { public: false, icon: Lock, label: "Private", hint: "Only invited people" },
  { public: true, icon: Globe, label: "Public", hint: "Anyone can join" },
];

const types = [
  { voice: false, icon: Hash, label: "Text", hint: "Messages and files" },
  { voice: true, icon: Volume2, label: "Voice", hint: "Talk and share screens" },
];

function CreateForm(props: { space: boolean; parent?: string; close: () => void }) {
  const [name, setName] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [voice, setVoice] = createSignal(false);
  const [alias, setAlias] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const server = serverOf(session()?.userId ?? "");
  const address = () => alias() ?? slug(name());
  let topic!: HTMLInputElement;

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!name().trim() || busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      const roomId = await createRoom({
        space: props.space,
        voice: voice(),
        name: name().trim(),
        topic: topic.value.trim(),
        public: open(),
        alias: open() ? address() || undefined : undefined,
        parent: props.parent,
      });
      props.close();
      if (props.space) setSpaceId(roomId);
      else goToRoom(roomId);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  return (
    <form class="create-form" onSubmit={submit}>
      <header class="dialog-header">
        <h2>{props.space ? "Create a space" : "Create a room"}</h2>
        <button type="button" class="icon-button" aria-label="Close" onClick={props.close}>
          <X size={18} />
        </button>
      </header>
      <div class="dialog-body create-body">
        <label class="field">
          Name
          <input
            data-autofocus
            value={name()}
            placeholder={props.space ? "My space" : "general"}
            maxLength={255}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <label class="field">
          Topic
          <input ref={topic} placeholder="Optional" maxLength={500} />
        </label>
        <Show when={!props.space}>
          <div class="create-kinds" role="radiogroup" aria-label="Room type">
            <For each={types}>
              {(type) => (
                <button
                  type="button"
                  role="radio"
                  class="create-kind"
                  classList={{ active: voice() === type.voice }}
                  aria-checked={voice() === type.voice}
                  onClick={() => setVoice(type.voice)}
                >
                  <type.icon size={20} />
                  <span class="create-kind-text">
                    <strong>{type.label}</strong>
                    <span>{type.hint}</span>
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
        <div class="create-kinds" role="radiogroup" aria-label="Who can join">
          <For each={kinds}>
            {(kind) => (
              <button
                type="button"
                role="radio"
                class="create-kind"
                classList={{ active: open() === kind.public }}
                aria-checked={open() === kind.public}
                onClick={() => setOpen(kind.public)}
              >
                <kind.icon size={20} />
                <span class="create-kind-text">
                  <strong>{kind.label}</strong>
                  <span>{kind.hint}</span>
                </span>
              </button>
            )}
          </For>
        </div>
        <Show when={open()}>
          <label class="field">
            Address
            <span class="create-address">
              <Hash size={16} />
              <input
                value={address()}
                placeholder="room-name"
                onInput={(event) => setAlias(event.currentTarget.value)}
              />
              <span>:{server}</span>
            </span>
          </label>
        </Show>
        <Show when={error()}>
          <p class="create-error">{error()}</p>
        </Show>
      </div>
      <footer class="dialog-actions">
        <button type="button" class="button" onClick={props.close}>
          Cancel
        </button>
        <button type="submit" class="button primary" disabled={!name().trim() || busy()}>
          <Show when={busy()} fallback={<Plus size={17} />}>
            <LoaderCircle size={17} class="spin" />
          </Show>
          Create
        </button>
      </footer>
    </form>
  );
}

export const openCreateRoom = (options: { space: boolean; parent?: string }) =>
  showDialog(
    (close) => <CreateForm space={options.space} parent={options.parent} close={close} />,
    options.space ? "Create a space" : "Create a room",
  );
