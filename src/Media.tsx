import { createResource, createSignal, Show } from "solid-js";
import {
  Download,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  LoaderCircle,
  Play,
} from "lucide-solid";
import { mediaUrl } from "./matrix/media";
import "./Media.css";

type Content = Record<string, any>;

const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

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

const boxStyle = (size: { width: number; height: number }) => ({
  width: `${size.width}px`,
  "aspect-ratio": `${size.width} / ${size.height}`,
});

export const fileName = (content: Content) => String(content.filename || content.body || "file");

export async function download(content: Content) {
  const url = await mediaUrl(String(content.url ?? ""));
  if (!url) return;
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(content);
  link.click();
}

export const thumbnailUrl = (mxc: string) => mediaUrl(mxc, 800, "scale");

export function Image(props: { content: Content; onOpen: () => void }) {
  const [loaded, setLoaded] = createSignal(false);
  const [url] = createResource(() => props.content.url as string | undefined, thumbnailUrl);
  return (
    <button
      class="media image"
      classList={{ loaded: loaded() }}
      type="button"
      style={boxStyle(fit(props.content.info ?? {}, 420, 340))}
      aria-label={String(props.content.body || "Image")}
      onClick={props.onOpen}
    >
      <Show when={url()}>
        {(src) => (
          <img src={src()} alt={String(props.content.body ?? "")} draggable={false} onLoad={() => setLoaded(true)} />
        )}
      </Show>
    </button>
  );
}

export function Video(props: { content: Content }) {
  const [playing, setPlaying] = createSignal(false);
  const info = () => (props.content.info ?? {}) as Content;
  const [poster] = createResource(() => info().thumbnail_url as string | undefined, thumbnailUrl);
  const [source] = createResource(
    () => (playing() ? (props.content.url as string | undefined) : undefined),
    (mxc) => mediaUrl(mxc),
  );
  return (
    <div class="media video loaded" style={boxStyle(fit(info(), 420, 340))}>
      <Show
        when={source()}
        fallback={
          <button class="video-poster" type="button" aria-label="Play video" onClick={() => setPlaying(true)}>
            <Show when={poster()}>{(src) => <img src={src()} alt="" draggable={false} />}</Show>
            <span class="video-play">
              <Show when={playing()} fallback={<Play size={22} fill="currentColor" />}>
                <LoaderCircle size={22} class="spin" />
              </Show>
            </span>
            <Show when={info().duration}>
              <span class="video-duration">{formatDuration(info().duration)}</span>
            </Show>
          </button>
        }
      >
        {(src) => <video src={src()} poster={poster()} controls autoplay playsinline />}
      </Show>
    </div>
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

export function FileCard(props: { content: Content }) {
  const [busy, setBusy] = createSignal(false);
  const save = async () => {
    setBusy(true);
    await download(props.content).finally(() => setBusy(false));
  };
  const Icon = fileIcon(props.content);
  const detail = () => {
    const size = props.content.info?.size;
    const extension = /\.([a-z0-9]{1,8})$/i.exec(fileName(props.content))?.[1]?.toUpperCase();
    return [extension, typeof size === "number" ? formatSize(size) : undefined].filter(Boolean).join(" · ");
  };
  return (
    <div class="file-card">
      <span class="file-icon">
        <Icon size={22} />
      </span>
      <span class="file-text">
        <span class="file-name" title={fileName(props.content)}>
          {fileName(props.content)}
        </span>
        <Show when={detail()}>
          <span class="file-detail">{detail()}</span>
        </Show>
      </span>
      <button class="icon-button" type="button" aria-label="Download" title="Download" onClick={save} disabled={busy()}>
        <Show when={busy()} fallback={<Download size={18} />}>
          <LoaderCircle size={18} class="spin" />
        </Show>
      </button>
    </div>
  );
}
