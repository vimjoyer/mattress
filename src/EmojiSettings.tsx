import { batch, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { GripVertical, ImagePlus, Plus, Search, Smile, Sticker, Trash2, Upload } from "lucide-solid";
import { CustomEmoji } from "./EmojiPicker";
import { MatrixError } from "./matrix/api";
import { callApi, state, uploadMedia } from "./matrix/client";
import { orderKey, slug, type Content, type Image, type Usage } from "./matrix/packs";
import { session } from "./matrix/session";
import { canSendState } from "./matrix/permissions";
import { sortable } from "./sortable";
import "./EmojiSettings.css";

type Row = { id: string; shortcode: string; image: Image; pending?: string };
type Target = { read: () => Promise<Content>; write: (content: Content) => Promise<unknown> };
type Removed = { row: Row; index: number; timer: ReturnType<typeof setTimeout> };

const usages: Usage[] = ["emoticon", "sticker"];
const packType = "im.ponies.room_emotes";
const enc = encodeURIComponent;

const isImage = (file: File) => file.type.startsWith("image/");

const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const readPack = (path: string) =>
  callApi<Content>("GET", path).catch((error): Content => {
    if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return {};
    throw error;
  });

const accountData = (type: string): Target => {
  const path = () => `/_matrix/client/v3/user/${enc(session()!.userId)}/account_data/${type}`;
  return {
    read: () => readPack(path()),
    write: (content) => callApi("PUT", path(), content),
  };
};

const roomPack = (roomId: string, key: string): Target => {
  const path = `/_matrix/client/v3/rooms/${enc(roomId)}/state/${packType}/${enc(key)}`;
  return {
    read: () => readPack(path),
    write: (content) => callApi("PUT", path, content),
  };
};

function Toggle(props: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      class="toggle"
      classList={{ on: props.on }}
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.on)}
    >
      <span />
    </button>
  );
}

function PackEditor(props: { target: Target; editable: boolean; fallbackName: string; extra?: JSX.Element }) {
  let list!: HTMLDivElement;
  let picker!: HTMLInputElement;
  let avatarPicker!: HTMLInputElement;
  const [loaded, setLoaded] = createSignal(false);
  const editable = () => loaded() && props.editable;
  const [error, setError] = createSignal<string>();
  const [query, setQuery] = createSignal("");
  const [hovered, setHovered] = createSignal<string>();
  const [dragging, setDragging] = createSignal(false);
  const [removed, setRemoved] = createSignal<Removed>();
  const [pack, setPack] = createStore({ name: "", avatar: undefined as string | undefined, usage: [...usages], rows: [] as Row[] });
  let original: Content = {};
  let saving: Promise<unknown> = Promise.resolve();

  const visible = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return needle
      ? pack.rows.filter((row) => `${row.shortcode} ${row.image.body ?? ""}`.toLowerCase().includes(needle))
      : pack.rows;
  });
  const previewRow = () => pack.rows.find((row) => row.id === hovered()) ?? visible()[0];

  const content = (): Content => {
    const { usage: _, ...packFields } = original.pack ?? {};
    return plain({
      ...original,
      pack: {
        ...packFields,
        display_name: pack.name || undefined,
        avatar_url: pack.avatar,
        ...(pack.usage.length === usages.length ? {} : { usage: [...pack.usage] }),
        [orderKey]: pack.rows.filter((row) => !row.pending).map((row) => row.shortcode),
      },
      images: Object.fromEntries(pack.rows.filter((row) => !row.pending).map((row) => [row.shortcode, row.image])),
    });
  };

  const save = () => {
    if (!editable()) return;
    const next = content();
    saving = saving
      .catch(() => {})
      .then(() => props.target.write(next))
      .then(
        () => {
          original = next;
          setError(undefined);
        },
        (failure: Error) => setError(failure.message || "Could not save"),
      );
  };

  const load = async () => {
    setError(undefined);
    try {
      const read = await props.target.read();
      original = read;
      const order = Array.isArray(read.pack?.[orderKey]) ? (read.pack[orderKey] as string[]) : [];
      const rank = (shortcode: string) => (order.includes(shortcode) ? order.indexOf(shortcode) : order.length);
      setPack({
        name: read.pack?.display_name ?? "",
        avatar: read.pack?.avatar_url,
        usage: read.pack?.usage?.length ? usages.filter((usage) => read.pack!.usage!.includes(usage)) : [...usages],
        rows: Object.entries(read.images ?? read.emoticons ?? {})
          .filter(([, image]) => typeof image?.url === "string")
          .sort(([a], [b]) => rank(a) - rank(b))
          .map(([shortcode, image]) => ({ id: crypto.randomUUID(), shortcode, image })),
      });
      setLoaded(true);
    } catch {
      setError("Couldn’t load this pack.");
    }
  };
  onMount(load);

  onMount(() => {
    const stop = sortable(list, {
      item: ".emote-row",
      handle: ".emote-grip",
      onDrop: (from, to) => {
        setPack("rows", (rows) => {
          const moved = rows[from]!;
          return rows.toSpliced(from, 1).toSpliced(to, 0, moved);
        });
        save();
      },
    });
    onCleanup(stop);
  });

  const uniqueCode = (base: string, except?: string) => {
    const taken = new Set(pack.rows.filter((row) => row.id !== except).map((row) => row.shortcode));
    if (!taken.has(base)) return base;
    let index = 2;
    while (taken.has(`${base}_${index}`)) index++;
    return `${base}_${index}`;
  };

  const addFiles = (files: Iterable<File>) => {
    if (!editable()) return;
    for (const file of [...files].filter(isImage)) {
      const id = crypto.randomUUID();
      const pending = URL.createObjectURL(file);
      setPack("rows", (rows) => [...rows, { id, shortcode: uniqueCode(slug(file.name)), image: { url: "" }, pending }]);
      uploadMedia(file).then(
        ({ url, info }) => {
          setPack("rows", (row) => row.id === id, { image: { url, info }, pending: undefined });
          URL.revokeObjectURL(pending);
          save();
        },
        (failure: Error) => {
          setPack("rows", (rows) => rows.filter((row) => row.id !== id));
          URL.revokeObjectURL(pending);
          setError(failure.message || "Upload failed");
        },
      );
    }
  };

  const rename = (row: Row, value: string) => {
    const next = slug(value);
    if (next === row.shortcode) return;
    setPack("rows", (candidate) => candidate.id === row.id, "shortcode", uniqueCode(next, row.id));
    save();
  };

  const toggleUsage = (row: Row, usage: Usage) => {
    const current = row.image.usage ?? pack.usage;
    const next = usages.filter((entry) => (entry === usage ? !current.includes(entry) : current.includes(entry)));
    if (!next.length) return;
    const inherited = next.length === pack.usage.length && next.every((entry) => pack.usage.includes(entry));
    setPack("rows", (candidate) => candidate.id === row.id, "image", "usage", inherited ? undefined : next);
    save();
  };

  const togglePackUsage = (usage: Usage) => {
    const next = usages.filter((entry) => (entry === usage ? !pack.usage.includes(entry) : pack.usage.includes(entry)));
    if (!next.length) return;
    setPack("usage", next);
    save();
  };

  const remove = (row: Row) => {
    const index = pack.rows.findIndex((candidate) => candidate.id === row.id);
    clearTimeout(removed()?.timer);
    batch(() => {
      setPack("rows", (rows) => rows.filter((candidate) => candidate.id !== row.id));
      setRemoved({ row, index, timer: setTimeout(() => setRemoved(undefined), 6000) });
    });
    save();
  };

  const undo = () => {
    const last = removed();
    if (!last) return;
    clearTimeout(last.timer);
    batch(() => {
      setPack("rows", (rows) => rows.toSpliced(last.index, 0, { ...last.row, shortcode: uniqueCode(last.row.shortcode) }));
      setRemoved(undefined);
    });
    save();
  };

  const setAvatar = (file: File | undefined) => {
    if (!file || !isImage(file)) return;
    uploadMedia(file).then(
      ({ url }) => {
        setPack("avatar", url);
        save();
      },
      (failure: Error) => setError(failure.message || "Upload failed"),
    );
  };

  onCleanup(() => {
    clearTimeout(removed()?.timer);
    for (const row of pack.rows) if (row.pending) URL.revokeObjectURL(row.pending);
  });

  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

  return (
    <div
      class="pack-editor"
      classList={{ dragging: dragging() }}
      tabIndex={-1}
      onDragOver={(event) => {
        if (!editable() || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!editable() || !hasFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        addFiles(event.dataTransfer!.files);
      }}
      onPaste={(event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter(isImage);
        if (!editable() || !files.length) return;
        event.preventDefault();
        addFiles(files);
      }}
    >
      <header class="pack-header">
        <button
          type="button"
          class="pack-avatar"
          aria-label="Change pack image"
          title={editable() ? "Change pack image" : undefined}
          disabled={!editable()}
          onClick={() => avatarPicker.click()}
        >
          <Show when={pack.avatar ?? pack.rows.find((row) => !row.pending)?.image.url} fallback={<ImagePlus size={22} />}>
            {(url) => <CustomEmoji url={url()} label="" size={40} />}
          </Show>
        </button>
        <input
          ref={avatarPicker}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            setAvatar(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <div class="pack-title">
          <input
            class="pack-name"
            value={pack.name}
            placeholder={props.fallbackName}
            aria-label="Pack name"
            readOnly={!editable()}
            onChange={(event) => {
              setPack("name", event.currentTarget.value.trim());
              save();
            }}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          />
          <div class="pack-usage">
            <button
              type="button"
              class="chip"
              classList={{ on: pack.usage.includes("emoticon") }}
              aria-pressed={pack.usage.includes("emoticon")}
              disabled={!editable()}
              onClick={() => togglePackUsage("emoticon")}
            >
              <Smile size={14} />
              Emoji
            </button>
            <button
              type="button"
              class="chip"
              classList={{ on: pack.usage.includes("sticker") }}
              aria-pressed={pack.usage.includes("sticker")}
              disabled={!editable()}
              onClick={() => togglePackUsage("sticker")}
            >
              <Sticker size={14} />
              Stickers
            </button>
          </div>
        </div>
        {props.extra}
      </header>
      <div class="pack-toolbar">
        <label class="pack-search">
          <Search size={15} />
          <input
            value={query()}
            placeholder="Search"
            aria-label="Search emoji"
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <Show when={editable()}>
          <button type="button" class="button primary" onClick={() => picker.click()}>
            <Upload size={16} />
            Upload
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              addFiles(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
            }}
          />
        </Show>
      </div>
      <Show when={previewRow()}>
        {(row) => (
          <div class="pack-preview" aria-hidden="true">
            <div class="pack-preview-big">
              <Show when={row().pending} fallback={<CustomEmoji url={row().image.url} label="" size={48} />}>
                {(src) => <img class="custom-emoji" style={{ "--size": "48px" }} src={src()} alt="" />}
              </Show>
            </div>
            <p>
              <span class="pack-preview-code">:{row().shortcode}:</span>
              <span class="pack-preview-line">
                Nice one{" "}
                <Show when={row().pending} fallback={<CustomEmoji url={row().image.url} label="" size={22} />}>
                  {(src) => <img class="custom-emoji" style={{ "--size": "22px" }} src={src()} alt="" />}
                </Show>
              </span>
            </p>
          </div>
        )}
      </Show>
      <div class="emote-list" ref={list} classList={{ filtered: !!query().trim() }}>
        <Show when={loaded()} fallback={
          <Show when={!error()} fallback={<button type="button" class="button" onClick={load}>Retry</button>}>
            <For each={[0, 1, 2, 3]}>{() => <EmoteSkeleton />}</For>
          </Show>
        }>
          <For each={visible()}>
            {(row) => (
              <div
                class="emote-row"
                classList={{ pending: !!row.pending }}
                onPointerEnter={() => setHovered(row.id)}
                onFocusIn={() => setHovered(row.id)}
              >
                <Show when={editable() && !query().trim()}>
                  <span class="emote-grip" aria-hidden="true">
                    <GripVertical size={16} />
                  </span>
                </Show>
                <span class="emote-image">
                  <Show when={row.pending} fallback={<CustomEmoji url={row.image.url} label={row.shortcode} size={32} />}>
                    {(src) => <img class="custom-emoji" style={{ "--size": "32px" }} src={src()} alt="" />}
                  </Show>
                </span>
                <label class="emote-code">
                  <span>:</span>
                  <input
                    value={row.shortcode}
                    aria-label="Shortcode"
                    readOnly={!editable()}
                    spellcheck={false}
                    onChange={(event) => {
                      rename(row, event.currentTarget.value);
                      event.currentTarget.value = row.shortcode;
                    }}
                    onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                  />
                  <span>:</span>
                </label>
                <div class="emote-usage">
                  <For each={usages}>
                    {(usage) => {
                      const on = () => (row.image.usage ?? pack.usage).includes(usage);
                      const label = usage === "emoticon" ? "Use as emoji" : "Use as sticker";
                      return (
                        <button
                          type="button"
                          class="icon-button small"
                          classList={{ on: on() }}
                          aria-label={label}
                          aria-pressed={on()}
                          title={label}
                          disabled={!editable() || !!row.pending}
                          onClick={() => toggleUsage(row, usage)}
                        >
                          {usage === "emoticon" ? <Smile size={15} /> : <Sticker size={15} />}
                        </button>
                      );
                    }}
                  </For>
                </div>
                <Show when={editable()}>
                  <button
                    type="button"
                    class="icon-button small danger"
                    aria-label={`Delete :${row.shortcode}:`}
                    title="Delete"
                    disabled={!!row.pending}
                    onClick={() => remove(row)}
                  >
                    <Trash2 size={15} />
                  </button>
                </Show>
              </div>
            )}
          </For>
          <Show when={!visible().length}>
            <div class="pack-empty">
              <Show when={query().trim()} fallback={<ImagePlus size={28} />}>
                <Search size={28} />
              </Show>
              <span>
                {query().trim() ? "No emoji found" : editable() ? "Drop or paste images to add emoji" : "No emoji yet"}
              </span>
            </div>
          </Show>
        </Show>
      </div>
      <Show when={removed()}>
        {(last) => (
          <div class="pack-toast" role="status">
            <span>Deleted :{last().row.shortcode}:</span>
            <button type="button" onClick={undo}>
              Undo
            </button>
          </div>
        )}
      </Show>
      <Show when={error()}>
        <p class="pack-error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={dragging()}>
        <div class="pack-drop">
          <Upload size={28} />
          Drop to add emoji
        </div>
      </Show>
    </div>
  );
}

function EmoteSkeleton() {
  return (
    <div class="emote-row" aria-hidden="true">
      <span class="skeleton-avatar" style={{ "--size": "32px" }} />
      <span class="skeleton-line" style={{ "--width": "8rem" }} />
    </div>
  );
}

export function EmojiSettings() {
  return <PackEditor target={accountData("im.ponies.user_emotes")} editable fallbackName="Personal" />;
}

export function RoomEmojiSettings(props: { roomId: string }) {
  const emoteRooms = accountData("im.ponies.emote_rooms");
  const [created, setCreated] = createSignal<string[]>([]);
  const [selected, setSelected] = createSignal<string>();
  const [enabled, setEnabled] = createStore<{ rooms: Record<string, Record<string, unknown>> }>({ rooms: {} });
  const prefix = () => `${props.roomId}/`;
  const room = () => state.rooms[props.roomId];
  const editable = () => canSendState(room(), session()?.userId ?? "", packType);

  const packs = createMemo(() => {
    const known = (state.packs[props.roomId] ?? []).map((pack) => ({
      key: pack.id.slice(prefix().length),
      name: pack.name,
      avatar: pack.avatar,
    }));
    const extra = created()
      .filter((key) => !known.some((pack) => pack.key === key))
      .map((key) => ({ key, name: "Untitled pack", avatar: undefined }));
    return [...known, ...extra];
  });
  const current = () => packs().find((pack) => pack.key === selected()) ?? packs()[0];

  const [globalReady, setGlobalReady] = createSignal(false);
  const [globalError, setGlobalError] = createSignal("");
  onMount(() => {
    void emoteRooms.read().then((content) => {
      setEnabled({ rooms: (content.rooms as never) ?? {} });
      setGlobalReady(true);
    }).catch(() => setGlobalError("Couldn’t load your shared packs."));
  });

  const global = (key: string) => !!enabled.rooms[props.roomId]?.[key];

  const setGlobal = (key: string, on: boolean) => {
    if (!globalReady()) return;
    const previous = plain(enabled.rooms);
    const roomKeys = plain(enabled.rooms[props.roomId] ?? {});
    if (on) roomKeys[key] = {};
    else delete roomKeys[key];
    const rooms = { ...previous, [props.roomId]: roomKeys };
    if (!Object.keys(roomKeys).length) delete rooms[props.roomId];
    setGlobalReady(false);
    setGlobalError("");
    setEnabled("rooms", reconcile(rooms));
    void emoteRooms.write({ rooms })
      .catch(() => {
        setEnabled("rooms", reconcile(previous));
        setGlobalError("Couldn’t save your shared packs.");
      })
      .finally(() => setGlobalReady(true));
  };

  const createPack = () => {
    const key = `pack_${Date.now().toString(36)}`;
    setCreated((keys) => [...keys, key]);
    setSelected(key);
    void roomPack(props.roomId, key).write({ pack: { display_name: "Untitled pack" }, images: {} });
  };

  return (
    <div class="room-emoji">
      <Show when={globalError()}><span class="pack-error" role="alert">{globalError()}</span></Show>
      <div class="pack-tabs" role="tablist" aria-label="Packs">
        <For each={packs()}>
          {(pack) => (
            <button
              type="button"
              role="tab"
              class="pack-tab"
              classList={{ active: current()?.key === pack.key }}
              aria-selected={current()?.key === pack.key}
              onClick={() => setSelected(pack.key)}
            >
              <Show when={pack.avatar} fallback={<Smile size={16} />}>
                {(url) => <CustomEmoji url={url()} label="" size={18} />}
              </Show>
              <span>{pack.name}</span>
            </button>
          )}
        </For>
        <Show when={editable()}>
          <button type="button" class="pack-tab add" onClick={createPack}>
            <Plus size={16} />
            New pack
          </button>
        </Show>
      </div>
      <Show
        when={current()}
        keyed
        fallback={
          <div class="pack-empty">
            <Smile size={28} />
            <span>This room has no emoji packs</span>
          </div>
        }
      >
        {(pack) => (
          <PackEditor
            target={roomPack(props.roomId, pack.key)}
            editable={editable()}
            fallbackName={room()?.name ?? "Room emoji"}
            extra={
              <label class="pack-global">
                <span>Use in all rooms</span>
                <Toggle on={global(pack.key)} disabled={!globalReady()} label="Use in all rooms" onChange={(on) => setGlobal(pack.key, on)} />
              </label>
            }
          />
        )}
      </Show>
    </div>
  );
}
