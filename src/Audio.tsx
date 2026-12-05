import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Download, LoaderCircle, Pause, Play } from "lucide-solid";
import { previewFor } from "./matrix/client";
import { mediaUrl, sourceOf } from "./matrix/media";
import type { TimelineEvent } from "./matrix/types";
import { download, fileName, formatSize } from "./Media";
import "./Audio.css";

type Content = Record<string, any>;

const rates = [1, 1.5, 2];
const barCount = 40;

const [current, setCurrent] = createSignal<HTMLAudioElement>();

const clock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const downsample = (values: unknown) => {
  if (!Array.isArray(values) || !values.length) return undefined;
  const numbers = values.map((value) => (typeof value === "number" && value > 0 ? value : 0));
  const bars = Array.from({ length: barCount }, (_, index) => {
    const start = Math.floor((index * numbers.length) / barCount);
    const end = Math.max(start + 1, Math.floor(((index + 1) * numbers.length) / barCount));
    return Math.max(...numbers.slice(start, end));
  });
  const peak = Math.max(...bars) || 1;
  return bars.map((value) => 0.12 + (0.88 * value) / peak);
};

export function AudioPlayer(props: { event: TimelineEvent; content: Content }) {
  let audio!: HTMLAudioElement;
  let frame = 0;
  let pendingSeek: number | undefined;
  const extra = () => (props.content["org.matrix.msc1767.audio"] ?? {}) as Content;
  const voice = () => props.content["org.matrix.msc3245.voice"] !== undefined;
  const bars = createMemo(() => downsample(extra().waveform));
  const [src, setSrc] = createSignal<string>();
  const [loading, setLoading] = createSignal(false);
  const [paused, setPaused] = createSignal(true);
  const [time, setTime] = createSignal(0);
  const [length, setLength] = createSignal(
    Number(props.content.info?.duration ?? extra().duration ?? 0) / 1000,
  );
  const [rate, setRate] = createSignal(1);
  const progress = () => (length() ? Math.min(1, time() / length()) : 0);

  const tick = () => {
    setTime(audio.currentTime);
    frame = requestAnimationFrame(tick);
  };

  const load = async () => {
    if (src()) return true;
    setLoading(true);
    const url = previewFor(props.event.txnId) ?? (await mediaUrl(sourceOf(props.content) ?? ""));
    setLoading(false);
    if (!url) return false;
    setSrc(url);
    return true;
  };

  const toggle = async () => {
    if (!(await load())) return;
    if (!audio.paused) return audio.pause();
    current()?.pause();
    audio.playbackRate = rate();
    void audio.play().catch(() => {});
  };

  const seek = (fraction: number) => {
    const clamped = Math.min(1, Math.max(0, fraction));
    setTime(clamped * length());
    if (src() && audio.readyState >= 1) audio.currentTime = clamped * (audio.duration || length());
    else {
      pendingSeek = clamped;
      void load();
    }
  };

  const scrub = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    seek((event.clientX - rect.left) / rect.width);
  };

  const cycleRate = () => {
    const next = rates[(rates.indexOf(rate()) + 1) % rates.length]!;
    setRate(next);
    audio.playbackRate = next;
  };

  onCleanup(() => {
    cancelAnimationFrame(frame);
    if (current() === audio) setCurrent(undefined);
  });

  return (
    <div class="audio" classList={{ voice: voice() }}>
      <Show when={!voice()}>
        <div class="audio-file">
          <span class="audio-name" title={fileName(props.content)}>
            {fileName(props.content)}
          </span>
          <Show when={typeof props.content.info?.size === "number"}>
            <span class="audio-size">{formatSize(props.content.info.size)}</span>
          </Show>
          <button
            class="icon-button"
            type="button"
            aria-label="Download"
            title="Download"
            onClick={() => download(props.content)}
          >
            <Download size={16} />
          </button>
        </div>
      </Show>
      <div class="audio-player">
        <button
          class="audio-play"
          type="button"
          aria-label={paused() ? "Play" : "Pause"}
          onClick={toggle}
          disabled={props.event.progress !== undefined}
        >
          <Show when={!loading()} fallback={<LoaderCircle size={18} class="spin" />}>
            <Show when={paused()} fallback={<Pause size={18} fill="currentColor" />}>
              <Play size={18} fill="currentColor" />
            </Show>
          </Show>
        </button>
        <div
          class="audio-track"
          classList={{ wave: !!bars() }}
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(length())}
          aria-valuenow={Math.round(time())}
          aria-valuetext={clock(time())}
          style={{ "--progress": progress() }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            scrub(event);
          }}
          onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && scrub(event)}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" ? 5 : event.key === "ArrowLeft" ? -5 : 0;
            if (!step || !length()) return;
            event.preventDefault();
            seek((time() + step) / length());
          }}
        >
          <Show when={bars()} fallback={<span class="audio-line" />}>
            {(values) => (
              <>
                <span class="audio-bars">
                  <For each={values()}>{(height) => <i style={{ "--height": height }} />}</For>
                </span>
                <span class="audio-bars played" aria-hidden="true">
                  <For each={values()}>{(height) => <i style={{ "--height": height }} />}</For>
                </span>
              </>
            )}
          </Show>
        </div>
        <span class="audio-time">{clock(paused() && !time() ? length() : time())}</span>
        <button
          class="audio-rate"
          type="button"
          aria-label="Playback speed"
          title="Playback speed"
          onClick={cycleRate}
        >
          {rate()}×
        </button>
      </div>
      <Show when={src()}>
        <audio
          ref={audio}
          src={src()}
          preload="auto"
          onLoadedMetadata={() => {
            if (Number.isFinite(audio.duration)) setLength(audio.duration);
            if (pendingSeek !== undefined) audio.currentTime = pendingSeek * (audio.duration || length());
            pendingSeek = undefined;
          }}
          onPlay={() => {
            setCurrent(audio);
            setPaused(false);
            frame = requestAnimationFrame(tick);
          }}
          onPause={() => {
            setPaused(true);
            cancelAnimationFrame(frame);
            setTime(audio.currentTime);
          }}
          onEnded={() => {
            audio.currentTime = 0;
            setTime(0);
          }}
          onWaiting={() => setLoading(true)}
          onPlaying={() => setLoading(false)}
        />
      </Show>
    </div>
  );
}
