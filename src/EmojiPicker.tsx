import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Apple, Car, Clock, Flag, Hand, Heart, Lightbulb, PawPrint, Search, Smile, Trophy } from "lucide-solid";
import {
  customEmojis,
  customPick,
  emojis,
  groups,
  loadEmojis,
  recentPicks,
  remember,
  searchEmojis,
  setTone,
  tone,
  unicodePick,
  type Picked,
} from "./emoji";
import { mediaUrl } from "./matrix/media";
import { dismiss, place, type Side } from "./popover";
import "./EmojiPicker.css";

export type { Picked } from "./emoji";

export type EmojiPickerRequest = {
  anchor: HTMLElement;
  roomId?: string;
  side?: Side;
  onPick: (picked: Picked) => void;
};

type Item = { key: string; pick: () => Picked };
type Section = { id: string; title: string; icon: () => JSX.Element; items: Item[] };

const fullWidth = 424;
const fullHeight = 472;
const cell = 40;
const toneHands = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];
const groupIcons = [Smile, Hand, Smile, PawPrint, Apple, Car, Trophy, Lightbulb, Heart, Flag];

const [request, setRequest] = createSignal<EmojiPickerRequest>();
let host: HTMLElement | undefined;

function mount() {
  if (host) return;
  host = document.createElement("div");
  document.body.append(host);
  render(() => <Picker />, host);
}

export function openEmojiPicker(next: EmojiPickerRequest) {
  void loadEmojis();
  mount();
  setRequest((current) => (current?.anchor === next.anchor ? undefined : next));
}

export const closeEmojiPicker = () => setRequest(undefined);

export const preloadEmojis = () => void loadEmojis().then(() => requestIdleCallback(mount));

export function CustomEmoji(props: { url: string; label: string; size: number }) {
  const [src] = createResource(
    () => props.url,
    (url) => mediaUrl(url, props.size * 2, "scale"),
  );
  return (
    <Show when={src()} fallback={<span class="custom-emoji" style={{ "--size": `${props.size}px` }} />}>
      {(url) => (
        <img class="custom-emoji" style={{ "--size": `${props.size}px` }} src={url()} alt={props.label} draggable={false} />
      )}
    </Show>
  );
}

function Glyph(props: { picked: Picked; size: number }) {
  return (
    <Show
      when={props.picked.kind === "custom" ? props.picked : undefined}
      fallback={<span class="glyph">{props.picked.kind === "unicode" ? props.picked.unicode : ""}</span>}
    >
      {(custom) => <CustomEmoji url={custom().url} label={`:${custom().shortcode}:`} size={props.size} />}
    </Show>
  );
}

const pickedKey = (picked: Picked) => (picked.kind === "unicode" ? picked.unicode : `${picked.url} ${picked.shortcode}`);

function Picker() {
  let panel!: HTMLDivElement;
  let grid!: HTMLDivElement;
  let search!: HTMLInputElement;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const [current, setCurrent] = createSignal("");
  const [tones, setTones] = createSignal(false);
  const [box, setBox] = createSignal({ left: 0, top: 0, width: fullWidth, height: fullHeight });
  const [cellColumns, setCellColumns] = createSignal(9);
  const measure = () => {
    const cells = grid.querySelector(".emoji-cells");
    if (cells) setCellColumns(Math.max(1, Math.floor(cells.clientWidth / cell)));
  };
  let restoreFocus: HTMLElement | undefined;

  const roomId = () => request()?.roomId;

  const unicodeSections = createMemo<Section[]>(() => {
    const list = emojis() ?? [];
    return groups.flatMap((title, group) => {
      const items = list
        .filter((emoji) => emoji.group === group)
        .map((emoji) => ({ key: emoji.unicode, pick: () => unicodePick(emoji) }));
      const Icon = groupIcons[group]!;
      return items.length ? [{ id: `group-${group}`, title, icon: () => <Icon size={20} />, items }] : [];
    });
  });

  const customSections = createMemo<Section[]>(() =>
    customEmojis(roomId()).map((pack) => ({
      id: `pack-${pack.id}`,
      title: pack.name,
      icon: () => <CustomEmoji url={pack.avatar ?? ""} label={pack.name} size={22} />,
      items: pack.emotes.map((emote) => {
        const picked = customPick(emote);
        return { key: pickedKey(picked), pick: () => picked };
      }),
    })),
  );

  const recentSection = createMemo<Section[]>(() => {
    if (!emojis()) return [];
    const items = recentPicks(roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked }));
    return items.length ? [{ id: "recent", title: "Recent", icon: () => <Clock size={20} />, items }] : [];
  });

  const searchSection = createMemo<Section[] | undefined>(() => {
    if (!query().trim()) return undefined;
    emojis();
    const items = searchEmojis(query(), roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked }));
    return [{ id: "search", title: items.length ? "Results" : "No emoji found", icon: () => <Search size={20} />, items }];
  });

  const browse = createMemo(() => [...recentSection(), ...customSections(), ...unicodeSections()]);
  const sections = createMemo(() => searchSection() ?? browse());

  const flat = createMemo(() => sections().flatMap((section) => section.items));
  const activeItem = () => flat()[active()];
  const preview = () => activeItem()?.pick();

  const offsets = createMemo(() => {
    let total = 0;
    return sections().map((section) => {
      const start = total;
      total += section.items.length;
      return start;
    });
  });

  const locate = (index: number) => {
    const starts = offsets();
    const section = starts.findLastIndex((start) => start <= index);
    return { section, offset: index - starts[section]! };
  };

  const move = (key: string) => {
    const list = sections();
    if (!flat().length) return;
    const columns = cellColumns();
    const { section, offset } = locate(active());
    const size = list[section]!.items.length;
    const column = offset % columns;
    const starts = offsets();
    if (key === "ArrowLeft") return setActive(Math.max(0, active() - 1));
    if (key === "ArrowRight") return setActive(Math.min(flat().length - 1, active() + 1));
    if (key === "ArrowDown") {
      if (offset + columns < size) return setActive(active() + columns);
      if (Math.floor(offset / columns) < Math.floor((size - 1) / columns)) return setActive(starts[section]! + size - 1);
      const next = list[section + 1];
      if (next) setActive(starts[section + 1]! + Math.min(column, next.items.length - 1));
      return;
    }
    if (offset >= columns) return setActive(active() - columns);
    const previous = list[section - 1];
    if (!previous) return;
    const lastRow = Math.floor((previous.items.length - 1) / columns) * columns;
    setActive(starts[section - 1]! + Math.min(lastRow + column, previous.items.length - 1));
  };

  const scrollToActive = () =>
    grid.querySelector(`[data-index="${active()}"]`)?.scrollIntoView({ block: "nearest" });

  const choose = (item: Item | undefined, keepOpen: boolean) => {
    const picked = item?.pick();
    const target = request();
    if (!picked || !target) return;
    remember(picked);
    target.onPick(picked);
    if (!keepOpen) setRequest(undefined);
  };

  const jump = (id: string) => {
    setQuery("");
    const element = grid.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
    if (element) grid.scrollTop = element.offsetTop;
  };

  const trackScroll = () => {
    const sections = [...grid.querySelectorAll<HTMLElement>("[data-section]")];
    const visible = sections.findLast((section) => section.offsetTop <= grid.scrollTop + 4) ?? sections[0];
    setCurrent(visible?.dataset.section ?? "");
  };

  createEffect(
    on(request, (next) => {
      if (!next) {
        setTones(false);
        restoreFocus?.focus();
        restoreFocus = undefined;
        return;
      }
      restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      const width = Math.min(fullWidth, innerWidth - 16);
      const height = Math.min(fullHeight, innerHeight - 16);
      setBox({ ...place(next.anchor.getBoundingClientRect(), width, height, next.side ?? "top"), width, height });
      setQuery("");
      setActive(0);
      grid.scrollTop = 0;
      trackScroll();
      search.focus();
      requestAnimationFrame(measure);
      const stop = dismiss(
        () => panel,
        () => next.anchor,
        () => setRequest(undefined),
      );
      onCleanup(stop);
    }),
  );

  createEffect(on(query, () => {
    setActive(0);
    grid.scrollTop = 0;
  }, { defer: true }));

  createEffect(
    on(sections, () =>
      requestAnimationFrame(() => {
        trackScroll();
        measure();
      }),
    ),
  );

  return (
    <div
      ref={panel}
      class="emoji-picker"
      hidden={!request()}
      style={{ left: `${box().left}px`, top: `${box().top}px`, width: `${box().width}px`, height: `${box().height}px` }}
      role="dialog"
      aria-label="Emoji"
    >
      <nav class="emoji-rail" aria-label="Categories">
        <For each={browse()}>
          {(section) => (
            <button
              type="button"
              class="emoji-rail-item"
              classList={{ active: current() === section.id }}
              title={section.title}
              aria-label={section.title}
              tabIndex={-1}
              onClick={() => jump(section.id)}
            >
              {section.icon()}
            </button>
          )}
        </For>
      </nav>
      <div class="emoji-main">
        <div class="emoji-search">
          <Search size={16} />
          <input
            ref={search}
            value={query()}
            placeholder="Search emoji"
            aria-label="Search emoji"
            aria-activedescendant={activeItem() ? `emoji-${active()}` : undefined}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
                event.preventDefault();
                move(event.key);
                scrollToActive();
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(activeItem(), event.shiftKey);
              }
            }}
          />
          <button
            type="button"
            class="emoji-tone"
            classList={{ open: tones() }}
            title="Skin tone"
            aria-label="Skin tone"
            aria-expanded={tones()}
            onClick={() => setTones(!tones())}
          >
            {toneHands[tone()]}
          </button>
          <Show when={tones()}>
            <div class="emoji-tones" role="listbox" aria-label="Skin tone">
              <For each={toneHands}>
                {(hand, index) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={tone() === index()}
                    classList={{ active: tone() === index() }}
                    onClick={() => {
                      setTone(index());
                      setTones(false);
                      search.focus();
                    }}
                  >
                    {hand}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
        <div class="emoji-grid" ref={grid} onScroll={trackScroll} role="listbox" aria-label="Emoji">
          <Show when={emojis()} fallback={<div class="emoji-loading" />}>
            <For each={sections()}>
              {(section, sectionIndex) => (
                <section
                  class="emoji-section"
                  data-section={section.id}
                  style={{ "--rows": Math.ceil(section.items.length / cellColumns()) }}
                >
                  <h4>{section.title}</h4>
                  <div class="emoji-cells">
                    <For each={section.items}>
                      {(item, index) => {
                        const flatIndex = () => offsets()[sectionIndex()]! + index();
                        return (
                          <button
                            type="button"
                            id={`emoji-${flatIndex()}`}
                            data-index={flatIndex()}
                            class="emoji-cell"
                            classList={{ active: active() === flatIndex() }}
                            role="option"
                            aria-label={item.pick().label}
                            aria-selected={active() === flatIndex()}
                            tabIndex={-1}
                            onPointerMove={() => active() !== flatIndex() && setActive(flatIndex())}
                            onClick={(event) => choose(item, event.shiftKey)}
                          >
                            <Glyph picked={item.pick()} size={28} />
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </section>
              )}
            </For>
          </Show>
        </div>
        <footer class="emoji-preview">
          <Show when={preview()}>
            {(picked) => (
              <>
                <Glyph picked={picked()} size={32} />
                <div class="emoji-preview-text">
                  <span class="emoji-preview-label">{picked().label}</span>
                  <Show when={picked().shortcode}>
                    <span class="emoji-preview-code">:{picked().shortcode}:</span>
                  </Show>
                </div>
              </>
            )}
          </Show>
        </footer>
      </div>
    </div>
  );
}
