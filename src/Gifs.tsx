import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Check, ExternalLink, ImagePlay, KeyRound, SearchX } from "lucide-solid";
import { klipyKey, rejected, searchGifs, setKlipyKey, type Gif } from "./klipy";
import "./Gifs.css";

export type GifHandle = {
  move: (key: string) => void;
  choose: () => void;
};

const columns = 2;

function Sentinel(props: { version: unknown; onVisible: () => void }) {
  let element!: HTMLDivElement;
  onMount(() => {
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && props.onVisible(), {
      root: element.parentElement,
      rootMargin: "240px",
    });
    createEffect(
      on(
        () => props.version,
        () => {
          observer.unobserve(element);
          observer.observe(element);
        },
      ),
    );
    onCleanup(() => observer.disconnect());
  });
  return <div ref={element} class="gif-sentinel" />;
}

function KeyForm() {
  let input!: HTMLInputElement;
  return (
    <form
      class="gif-key"
      onSubmit={(event) => {
        event.preventDefault();
        setKlipyKey(input.value);
      }}
    >
      <KeyRound size={28} />
      <strong>Add a Klipy key to search GIFs</strong>
      <input ref={input} class="gif-key-input" placeholder="Paste your Klipy key" aria-label="Klipy key" spellcheck={false} />
      <div class="gif-key-actions">
        <a class="button" href="https://partner.klipy.com" target="_blank" rel="noreferrer">
          <ExternalLink size={16} />
          Get a key
        </a>
        <button type="submit" class="button primary">
          <Check size={16} />
          Save
        </button>
      </div>
    </form>
  );
}

export function GifPanel(props: { query: string; onSend: (gif: Gif) => void; ref: (handle: GifHandle) => void }) {
  let list!: HTMLDivElement;
  const [debounced, setDebounced] = createSignal(props.query);
  const [gifs, setGifs] = createSignal<Gif[]>([]);
  const [page, setPage] = createSignal(1);
  const [more, setMore] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [active, setActive] = createSignal(0);
  let generation = 0;

  createEffect(
    on(
      () => props.query,
      (query) => {
        const timer = setTimeout(() => setDebounced(query), query.trim() ? 250 : 0);
        onCleanup(() => clearTimeout(timer));
      },
    ),
  );

  const fetchPage = (query: string, number: number, reset: boolean) => {
    const id = reset ? ++generation : generation;
    setLoading(true);
    setError(undefined);
    searchGifs(query, number)
      .then(
        (result) => {
          if (id !== generation) return;
          setGifs((current) => {
            if (reset) return result.gifs;
            const known = new Set(current.map((gif) => gif.id));
            return [...current, ...result.gifs.filter((gif) => !known.has(gif.id))];
          });
          setPage(number);
          setMore(result.more);
        },
        (failure: Error) => id === generation && setError(failure.message),
      )
      .finally(() => id === generation && setLoading(false));
  };

  createEffect(
    on([debounced, klipyKey], ([query, key]) => {
      if (!key) return;
      setActive(0);
      if (list) list.scrollTop = 0;
      fetchPage(query, 1, true);
    }),
  );

  const loadMore = () => {
    if (more() && !loading() && !error()) fetchPage(debounced(), page() + 1, false);
  };

  const scrollToActive = () => list?.querySelector(`[data-index="${active()}"]`)?.scrollIntoView({ block: "nearest" });

  props.ref({
    move: (key) => {
      const count = gifs().length;
      if (!count) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key] ?? 0;
      setActive((index) => Math.min(count - 1, Math.max(0, index + step)));
      scrollToActive();
      if (active() >= count - columns * 2) loadMore();
    },
    choose: () => {
      const gif = gifs()[active()];
      if (gif) props.onSend(gif);
    },
  });

  return (
    <Show when={klipyKey()} fallback={<KeyForm />}>
      <div class="gif-grid" ref={list} role="listbox" aria-label="GIFs">
        <For each={gifs()}>
          {(gif, index) => (
            <button
              type="button"
              class="gif-cell"
              classList={{ active: active() === index() }}
              data-index={index()}
              role="option"
              aria-label={gif.title}
              aria-selected={active() === index()}
              title={gif.title}
              tabIndex={-1}
              onPointerMove={() => active() !== index() && setActive(index())}
              onClick={() => props.onSend(gif)}
            >
              <img src={gif.preview.url} alt="" loading="lazy" draggable={false} />
            </button>
          )}
        </For>
        <Show when={loading()}>
          <For each={Array.from({ length: gifs().length ? 4 : 10 })}>{() => <span class="gif-skeleton skeleton-line" />}</For>
        </Show>
        <Show when={!loading() && (error() || !gifs().length)}>
          <div class="gif-empty">
            <Show when={error()} fallback={<SearchX size={28} />}>
              <ImagePlay size={28} />
            </Show>
            <span>{error() ?? "No GIFs found"}</span>
            <Show when={error() === rejected}>
              <button type="button" class="button" onClick={() => setKlipyKey("")}>
                <KeyRound size={16} />
                Change key
              </button>
            </Show>
          </div>
        </Show>
        <Sentinel version={gifs()} onVisible={loadMore} />
      </div>
    </Show>
  );
}
