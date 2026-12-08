import { createEffect, createMemo, createResource, createSignal, Show, type JSX } from "solid-js";
import {
  Download,
  EyeOff,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  ImageIcon,
  ImageOff,
  LoaderCircle,
  Play,
  X,
} from "lucide-solid";
import { blurhashUrl } from "./blurhash";
import { cancelUpload, previewFor, releasePreview } from "./matrix/client";
import { mediaUrl, sourceOf, stillUrl, thumbnailSourceOf, type MediaSource } from "./matrix/media";
import type { TimelineEvent } from "./matrix/types";
import { autoplayMedia, imageSize } from "./settings";
import { observeVisible } from "./visible";
import "./Media.css";

type Content = Record<string, any>;

const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
const autoplayLimit = 25 * 1024 * 1024;
const preload = "800px 0px";

export function formatSize(bytes: number) {
  const power = Math.min(units.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)));
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: units[power],
    unitDisplay: "short",
    maximumFractionDigits: power ? 1 : 0,
  }).format(bytes / 1024 ** power);
}

const formatDuration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const fit = (info: Content, maxWidth: number, maxHeight: number) => {
  const width = info.w || 320;
  const height = info.h || 240;
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
};

const placeholder = (info: Content) => {
  const hash = info["xyz.amorgan.blurhash"];
  const url = typeof hash === "string" ? blurhashUrl(hash) : undefined;
  return url ? `url(${url})` : undefined;
};

export const mediaBounds = () => ({ width: Math.round(imageSize() * 1.3), height: imageSize() });

const boxStyle = (info: Content) => {
  const size = fit(info, mediaBounds().width, mediaBounds().height);
  return {
    width: `${size.width}px`,
    "aspect-ratio": `${size.width} / ${size.height}`,
    "background-image": placeholder(info),
  };
};

const isSpoiler = (content: Content) => content["page.codeberg.everypizza.msc4193.spoiler"] === true;

export const fileName = (content: Content) => String(content.filename || content.body || "file");

export async function download(content: Content) {
  const source = sourceOf(content);
  const url = source && (await mediaUrl(source));
  if (!url) return;
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(content);
  link.click();
}

export const thumbnailUrl = (source: MediaSource) => mediaUrl(source, 800, "scale");

function Progress(props: { event: TimelineEvent }) {
  const radius = 18;
  const length = 2 * Math.PI * radius;
  return (
    <div class="upload-progress">
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={radius} />
        <circle
          class="upload-progress-value"
          cx="22"
          cy="22"
          r={radius}
          style={{
            "stroke-dasharray": `${length}`,
            "stroke-dashoffset": `${length * (1 - (props.event.progress ?? 0))}`,
          }}
        />
      </svg>
      <button
        type="button"
        aria-label="Cancel upload"
        title="Cancel upload"
        onClick={(event) => {
          event.stopPropagation();
          cancelUpload(props.event.txnId ?? props.event.id);
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}

function Spoiler(props: { content: Content; children: (revealed: () => boolean) => JSX.Element }) {
  const [revealed, setRevealed] = createSignal(!isSpoiler(props.content));
  return (
    <div class="media-spoiler" classList={{ hidden: !revealed() }}>
      {props.children(revealed)}
      <Show when={!revealed()}>
        <button class="spoiler-cover" type="button" onClick={() => setRevealed(true)}>
          <span>
            <EyeOff size={16} />
            Spoiler
          </span>
        </button>
      </Show>
    </div>
  );
}

export function Image(props: {
  event: TimelineEvent;
  content: Content;
  blocked?: boolean;
  onOpen: () => void;
}) {
  const [near, setNear] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const [shown, setShown] = createSignal(false);
  const hidden = () => props.blocked && !shown();
  const info = () => (props.content.info ?? {}) as Content;
  const animated = () =>
    info().mimetype === "image/gif" && autoplayMedia() && (info().size ?? 0) < autoplayLimit;
  const still = () => info().mimetype === "image/gif" && !animated();
  const [broken, setBroken] = createSignal(false);
  const [remote] = createResource(
    () => (near() && !hidden() ? sourceOf(props.content) : undefined),
    async (source) => {
      const url =
        (!animated() && (await thumbnailUrl(source))) || (await (still() ? stillUrl(source) : mediaUrl(source)));
      if (!url) return null;
      const image = new window.Image();
      image.src = url;
      await image.decode().catch(() => {});
      return url;
    },
  );
  createEffect(() => remote() && releasePreview(props.event.txnId));
  const src = () => (hidden() ? undefined : remote()) ?? previewFor(props.event.txnId);
  const failed = () => !hidden() && (broken() || (remote() === null && !src()));
  return (
    <Spoiler content={props.content}>
      {() => (
        <button
          ref={(element) => observeVisible(element, (visible) => visible && setNear(true), preload)}
          class="media image"
          classList={{ loaded: loaded() || hidden() || failed() }}
          type="button"
          style={boxStyle(info())}
          aria-label={hidden() ? "Show image" : String(props.content.body || "Image")}
          onClick={() => {
            if (hidden()) setShown(true);
            else if (props.event.progress === undefined && !failed()) props.onOpen();
          }}
        >
          <Show when={hidden()}>
            <span class="media-reveal">
              <ImageIcon size={16} />
              Show image
            </span>
          </Show>
          <Show when={failed()}>
            <span class="media-failed">
              <ImageOff size={16} />
              Image unavailable
            </span>
          </Show>
          <Show when={src()}>
            {(url) => (
              <img
                src={url()}
                alt={String(props.content.body ?? "")}
                draggable={false}
                onLoad={() => setLoaded(true)}
                onError={() => setBroken(true)}
              />
            )}
          </Show>
          <Show when={still()}>
            <span class="media-badge">GIF</span>
          </Show>
          <Show when={props.event.progress !== undefined}>
            <Progress event={props.event} />
          </Show>
        </button>
      )}
    </Spoiler>
  );
}

export function Video(props: { event: TimelineEvent; content: Content }) {
  let player: HTMLVideoElement | undefined;
  const [near, setNear] = createSignal(false);
  const [requested, setRequested] = createSignal(false);
  const [controls, setControls] = createSignal(false);
  const info = () => (props.content.info ?? {}) as Content;
  const autoplay = createMemo(() => autoplayMedia() && (info().size ?? Infinity) < autoplayLimit);
  const [poster] = createResource(
    () => (near() ? thumbnailSourceOf(info()) : undefined),
    thumbnailUrl,
  );
  const [remote] = createResource(
    () => ((near() && autoplay()) || requested() ? sourceOf(props.content) : undefined),
    (source) => mediaUrl(source),
  );
  const source = () => remote() ?? previewFor(props.event.txnId);
  const play = () => {
    setRequested(true);
    setControls(true);
    if (player) {
      player.muted = false;
      void player.play();
    }
  };
  return (
    <Spoiler content={props.content}>
      {(revealed) => (
        <div
          ref={(element) => {
            observeVisible(element, (visible) => visible && setNear(true), preload);
            observeVisible(element, (visible) => {
              if (!player || controls()) return;
              if (visible && revealed()) void player.play().catch(() => {});
              else player.pause();
            });
          }}
          class="media video loaded"
          style={boxStyle(info())}
        >
          <Show
            when={source()}
            fallback={
              <button class="video-poster" type="button" aria-label="Play video" onClick={play}>
                <Show when={poster()}>{(src) => <img src={src()} alt="" draggable={false} />}</Show>
                <span class="video-play">
                  <Show when={requested()} fallback={<Play size={22} fill="currentColor" />}>
                    <LoaderCircle size={22} class="spin" />
                  </Show>
                </span>
              </button>
            }
          >
            {(src) => (
              <video
                ref={player}
                src={src()}
                poster={poster()}
                controls={controls()}
                autoplay={revealed() && (controls() || autoplay())}
                muted={!controls()}
                loop={!controls()}
                playsinline
                onClick={(event) => {
                  if (controls()) return;
                  event.preventDefault();
                  play();
                }}
              />
            )}
          </Show>
          <Show when={!controls() && info().duration}>
            <span class="media-badge">{formatDuration(info().duration)}</span>
          </Show>
          <Show when={props.event.progress !== undefined}>
            <Progress event={props.event} />
          </Show>
        </div>
      )}
    </Spoiler>
  );
}

const fileIcon = (content: Content) => {
  const mime = String(content.info?.mimetype ?? "");
  if (content.msgtype === "m.audio" || mime.startsWith("audio/")) return FileAudio;
  if (content.msgtype === "m.video" || mime.startsWith("video/")) return FileVideo;
  if (mime.startsWith("image/")) return FileImage;
  if (/zip|tar|compress|rar|7z|gzip/.test(mime)) return FileArchive;
  if (/json|javascript|xml|x-sh|x-python|typescript/.test(mime)) return FileCode;
  if (mime.startsWith("text/") || mime === "application/pdf") return FileText;
  return File;
};

export function FileCard(props: { event: TimelineEvent; content: Content }) {
  const [busy, setBusy] = createSignal(false);
  const save = async () => {
    setBusy(true);
    await download(props.content).finally(() => setBusy(false));
  };
  const Icon = fileIcon(props.content);
  const detail = () => {
    const size = props.content.info?.size;
    const extension = /\.([a-z0-9]{1,8})$/i.exec(fileName(props.content))?.[1]?.toUpperCase();
    return [extension, typeof size === "number" ? formatSize(size) : undefined].filter(Boolean).join(", ");
  };
  return (
    <div class="file-card" classList={{ uploading: props.event.progress !== undefined }}>
      <span class="file-icon">
        <Icon size={22} />
      </span>
      <span class="file-text">
        <span class="file-name" title={fileName(props.content)}>
          {fileName(props.content)}
        </span>
        <Show
          when={props.event.progress === undefined}
          fallback={
            <span class="file-bar">
              <span style={{ width: `${(props.event.progress ?? 0) * 100}%` }} />
            </span>
          }
        >
          <Show when={detail()}>
            <span class="file-detail">{detail()}</span>
          </Show>
        </Show>
      </span>
      <Show
        when={props.event.progress === undefined}
        fallback={
          <button
            class="icon-button"
            type="button"
            aria-label="Cancel upload"
            title="Cancel upload"
            onClick={() => cancelUpload(props.event.txnId ?? props.event.id)}
          >
            <X size={18} />
          </button>
        }
      >
        <button
          class="icon-button"
          type="button"
          aria-label="Download"
          title="Download"
          onClick={save}
          disabled={busy()}
        >
          <Show when={busy()} fallback={<Download size={18} />}>
            <LoaderCircle size={18} class="spin" />
          </Show>
        </button>
      </Show>
    </div>
  );
}
