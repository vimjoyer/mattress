import { createEffect, createResource, createSignal, For, Show } from "solid-js";
import { Play } from "lucide-solid";
import { loadPreview, state } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import type { LinkPreview } from "./matrix/types";
import { mediaBounds } from "./Media";
import { externalEmbeds } from "./settings";
import { observeVisible } from "./visible";
import "./Preview.css";

const urlPattern = /https?:\/\/[^\s<>"'`]+/g;
const trailing = /[).,;:!?\]}'"*_~]+$/;
const imageExtension = /\.(png|jpe?g|gif|webp|avif)$/i;

export const linksOf = (text: string) =>
  [...new Set((text.match(urlPattern) ?? []).map((url) => url.replace(trailing, "")))]
    .filter((url) => URL.canParse(url) && new URL(url).hostname !== "matrix.to")
    .slice(0, 2);

const youtubeId = (url: string) => {
  const { hostname, pathname, searchParams } = new URL(url);
  const host = hostname.replace(/^(www|m|music)\./, "");
  const id =
    host === "youtu.be"
      ? pathname.split("/")[1]
      : host === "youtube.com"
        ? pathname === "/watch"
          ? searchParams.get("v")
          : /^\/(shorts|embed|live)\/([^/]+)/.exec(pathname)?.[2]
        : undefined;
  return id && /^[\w-]{6,20}$/.test(id) ? id : undefined;
};

const isEmpty = (preview: LinkPreview) => !preview.title && !preview.description && !preview.image;

const imageBox = (preview: LinkPreview, maxWidth: number, maxHeight: number) => {
  const width = preview.width || 16;
  const height = preview.height || 9;
  const scale = Math.min(maxWidth / width, maxHeight / height);
  return {
    width: `${Math.round(Math.min(maxWidth, width * scale))}px`,
    "aspect-ratio": `${width} / ${height}`,
  };
};

function PreviewImage(props: { mxc: string; size: number }) {
  const [src] = createResource(
    () => props.mxc,
    (mxc) => mediaUrl(mxc, props.size, "scale"),
  );
  const [loaded, setLoaded] = createSignal(false);
  return (
    <Show when={src()}>
      {(url) => (
        <img
          classList={{ loaded: loaded() }}
          src={url()}
          alt=""
          loading="lazy"
          draggable={false}
          onLoad={() => setLoaded(true)}
        />
      )}
    </Show>
  );
}

function YouTube(props: { id: string; url: string; preview: LinkPreview }) {
  const [playing, setPlaying] = createSignal(false);
  return (
    <div class="embed-video">
      <Show
        when={playing()}
        fallback={
          <button
            class="embed-poster"
            type="button"
            aria-label={`Play ${props.preview.title ?? "video"}`}
            onClick={() => setPlaying(true)}
          >
            <Show when={props.preview.image}>{(mxc) => <PreviewImage mxc={mxc()} size={800} />}</Show>
            <span class="video-play">
              <Play size={22} fill="currentColor" />
            </span>
          </button>
        }
      >
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${props.id}?autoplay=1`}
          title={props.preview.title ?? "YouTube video"}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </Show>
    </div>
  );
}

function Card(props: { url: string; preview: LinkPreview }) {
  const video = () => (externalEmbeds() ? youtubeId(props.url) : undefined);
  const large = () =>
    !video() &&
    !!props.preview.image &&
    (props.preview.width ?? 0) >= 400 &&
    (props.preview.width ?? 0) >= (props.preview.height ?? 0);
  return (
    <Show
      when={!imageExtension.test(new URL(props.url).pathname) || !props.preview.image}
      fallback={
        <a
          class="embed-image"
          href={props.url}
          target="_blank"
          rel="noreferrer noopener"
          style={imageBox(props.preview, mediaBounds().width, mediaBounds().height)}
        >
          <PreviewImage mxc={props.preview.image!} size={800} />
        </a>
      }
    >
      <div class="embed" classList={{ large: large() || !!video() }}>
        <div class="embed-text">
          <Show when={props.preview.site}>
            <span class="embed-site">{props.preview.site}</span>
          </Show>
          <Show when={props.preview.title}>
            <a class="embed-title" href={props.url} target="_blank" rel="noreferrer noopener">
              {props.preview.title}
            </a>
          </Show>
          <Show when={props.preview.description}>
            <p class="embed-description">{props.preview.description}</p>
          </Show>
        </div>
        <Show when={video()}>{(id) => <YouTube id={id()} url={props.url} preview={props.preview} />}</Show>
        <Show when={!video() && props.preview.image}>
          {(mxc) => (
            <a
              class="embed-media"
              href={props.url}
              target="_blank"
              rel="noreferrer noopener"
              tabIndex={-1}
              style={large() ? imageBox(props.preview, 400, 300) : undefined}
            >
              <PreviewImage mxc={mxc()} size={large() ? 800 : 160} />
            </a>
          )}
        </Show>
      </div>
    </Show>
  );
}

function LinkCard(props: { url: string }) {
  const [near, setNear] = createSignal(false);
  createEffect(() => near() && loadPreview(props.url));
  const preview = () => state.previews[props.url];
  return (
    <div
      class="link-preview"
      ref={(element) => observeVisible(element, (visible) => visible && setNear(true), "800px 0px")}
    >
      <Show when={preview() && !isEmpty(preview()!) && preview()}>
        {(current) => <Card url={props.url} preview={current()} />}
      </Show>
    </div>
  );
}

export function LinkPreviews(props: { text: string }) {
  return <For each={linksOf(props.text)}>{(url) => <LinkCard url={url} />}</For>;
}
