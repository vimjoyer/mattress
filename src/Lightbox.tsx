import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { Portal } from "solid-js/web";
import { Check, ChevronLeft, ChevronRight, Copy, Download, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { memberOf } from "./matrix/client";
import { mediaUrl, sourceOf } from "./matrix/media";
import type { TimelineEvent } from "./matrix/types";
import { download, thumbnailUrl } from "./Media";
import { closeOnBack } from "./nav";
import "./Lightbox.css";

type Point = { x: number; y: number };

const [viewing, setViewing] = createSignal<{ roomId: string; eventId: string; events: TimelineEvent[] }>();

export const openLightbox = (roomId: string, eventId: string, events: TimelineEvent[]) =>
  setViewing({ roomId, eventId, events });

export const openImage = (mxc: string, name: string, sender: string) =>
  setViewing({
    roomId: "",
    eventId: mxc,
    events: [{ id: mxc, type: "m.room.message", sender, ts: Date.now(), content: { msgtype: "m.image", url: mxc, body: name } }],
  });

export const isImage = (event: TimelineEvent) =>
  !event.redacted &&
  sourceOf(event.content) !== undefined &&
  (event.type === "m.sticker" || event.content.msgtype === "m.image");

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const friction = 0.94;
const closeDistance = 120;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

async function copyImage(url: string) {
  const blob = await fetch(url).then((response) => response.blob());
  const png =
    blob.type === "image/png"
      ? blob
      : await createImageBitmap(blob).then((bitmap) => {
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
          return canvas.convertToBlob({ type: "image/png" });
        });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function Viewer(props: { roomId: string; eventId: string; events: TimelineEvent[] }) {
  let stage!: HTMLDivElement;
  let image: HTMLImageElement | undefined;
  let glide = 0;
  const images = createMemo(() => props.events.filter(isImage));
  const index = () => images().findIndex((event) => event.id === props.eventId);
  const event = () => images()[index()] ?? props.events.find((e) => e.id === props.eventId);
  const content = () => event()?.content ?? {};
  const [thumb] = createResource(() => sourceOf(content()), thumbnailUrl);
  const [full] = createResource(
    () => sourceOf(content()),
    (source) => mediaUrl(source),
  );
  const [scale, setScale] = createSignal(1);
  const [offset, setOffset] = createSignal<Point>({ x: 0, y: 0 });
  const [swipe, setSwipe] = createSignal(0);
  const [smooth, setSmooth] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [viewport, setViewport] = createSignal({ width: innerWidth, height: innerHeight });
  const pointers = new Map<number, Point>();
  let velocity: Point = { x: 0, y: 0 };
  let lastMove = 0;
  let moved = false;
  let swiping = false;
  let onBackdrop = false;
  let lastTap = { at: 0, x: 0, y: 0 };

  const size = () => {
    const info = content().info ?? {};
    const width = info.w || 800;
    const height = info.h || 600;
    const fit = Math.min(1, (viewport().width * 0.92) / width, (viewport().height - 128) / height);
    return { width: Math.round(width * fit), height: Math.round(height * fit) };
  };

  const actualScale = () => {
    const natural = image?.naturalWidth || content().info?.w || 0;
    return natural / size().width;
  };

  const maxScale = () => Math.max(8, actualScale());

  const clamp = (point: Point, zoom: number) => {
    const limitX = Math.max(0, (size().width * zoom - stage.clientWidth) / 2);
    const limitY = Math.max(0, (size().height * zoom - stage.clientHeight) / 2);
    return {
      x: Math.min(limitX, Math.max(-limitX, point.x)),
      y: Math.min(limitY, Math.max(-limitY, point.y)),
    };
  };

  const local = (point: Point) => {
    const rect = stage.getBoundingClientRect();
    return { x: point.x - rect.left - rect.width / 2, y: point.y - rect.top - rect.height / 2 };
  };

  const zoomAt = (next: number, at: Point) => {
    const zoom = Math.min(maxScale(), Math.max(1, next));
    const ratio = zoom / scale();
    const anchor = local(at);
    const current = offset();
    setOffset(
      clamp(
        { x: anchor.x - (anchor.x - current.x) * ratio, y: anchor.y - (anchor.y - current.y) * ratio },
        zoom,
      ),
    );
    setScale(zoom);
  };

  const stopGlide = () => cancelAnimationFrame(glide);

  const startGlide = () => {
    const frame = () => {
      velocity = { x: velocity.x * friction, y: velocity.y * friction };
      if (Math.hypot(velocity.x, velocity.y) < 0.02) return;
      setOffset((current) =>
        clamp({ x: current.x + velocity.x * 16, y: current.y + velocity.y * 16 }, scale()),
      );
      glide = requestAnimationFrame(frame);
    };
    glide = requestAnimationFrame(frame);
  };

  const reset = () => {
    stopGlide();
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const step = (delta: number) => {
    const next = images()[index() + delta];
    if (!next) return;
    setSmooth(false);
    reset();
    setViewing({ roomId: props.roomId, eventId: next.id, events: props.events });
  };

  const close = () => setViewing(undefined);
  onCleanup(closeOnBack(close));

  const copy = async () => {
    const url = full() ?? thumb();
    if (!url) return;
    await copyImage(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
    else if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerDown = (event: PointerEvent) => {
    if ((event.target as HTMLElement).closest("button")) return;
    stopGlide();
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    velocity = { x: 0, y: 0 };
    lastMove = event.timeStamp;
    moved = false;
    onBackdrop = event.target === stage;
    swiping = event.pointerType === "touch" && scale() === 1 && pointers.size === 1;
    setSmooth(false);
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const elapsed = Math.max(1, event.timeStamp - lastMove);
    const delta = { x: next.x - previous.x, y: next.y - previous.y };
    velocity = {
      x: velocity.x * 0.6 + (delta.x / elapsed) * 0.4,
      y: velocity.y * 0.6 + (delta.y / elapsed) * 0.4,
    };
    lastMove = event.timeStamp;
    if (distance(previous, next) > 2) moved = true;
    if (pointers.size === 2) {
      swiping = false;
      setSwipe(0);
      const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
      const before = middle(previous, other);
      const after = middle(next, other);
      zoomAt(scale() * (distance(next, other) / Math.max(1, distance(previous, other))), after);
      setOffset((current) =>
        clamp({ x: current.x + after.x - before.x, y: current.y + after.y - before.y }, scale()),
      );
    } else if (swiping) {
      setSwipe((current) => current + delta.y);
    } else if (scale() > 1) {
      setOffset((current) => clamp({ x: current.x + delta.x, y: current.y + delta.y }, scale()));
    }
    pointers.set(event.pointerId, next);
  };

  const onPointerUp = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    setDragging(pointers.size > 0);
    if (pointers.size) return;
    if (swiping) {
      swiping = false;
      if (Math.abs(swipe()) > closeDistance || Math.abs(velocity.y) > 0.8) return close();
      setSmooth(true);
      setSwipe(0);
      return;
    }
    if (moved && scale() > 1 && event.timeStamp - lastMove < 80) startGlide();
    if (moved) return;
    const tap = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    const double = tap.at - lastTap.at < 320 && distance(tap, lastTap) < 24;
    lastTap = double ? { at: 0, x: 0, y: 0 } : tap;
    if (double) toggleZoom(tap);
    else if (onBackdrop && scale() === 1) close();
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    stopGlide();
    setSmooth(false);
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomAt(scale() * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0015)), {
      x: event.clientX,
      y: event.clientY,
    });
  };

  const toggleZoom = (at: Point) => {
    setSmooth(true);
    if (scale() > 1) reset();
    else zoomAt(actualScale() > 1.1 ? actualScale() : 2.5, at);
  };

  const onResize = () => {
    setSmooth(false);
    reset();
    setViewport({ width: innerWidth, height: innerHeight });
  };

  createEffect(on(() => props.eventId, reset));
  onMount(() => {
    addEventListener("keydown", onKey, true);
    addEventListener("resize", onResize);
    stage.addEventListener("wheel", onWheel, { passive: false });
  });
  onCleanup(() => {
    stopGlide();
    removeEventListener("keydown", onKey, true);
    removeEventListener("resize", onResize);
  });

  const sender = () => event()?.sender ?? "";
  const member = () =>
    props.roomId ? memberOf(props.roomId, sender()) : { name: String(content().body ?? ""), avatar: content().url };
  const name = () => member().name || localpart(sender());
  const fade = () => Math.max(0, 1 - Math.abs(swipe()) / 400);

  return (
    <div
      class="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={String(content().body ?? "Image")}
      style={{ "--fade": fade() }}
    >
      <header class="lightbox-bar">
        <Show when={event()}>
          {(current) => (
            <div class="lightbox-meta">
              <Avatar id={sender()} name={name()} mxc={member().avatar} size={32} />
              <span>
                <strong>{name()}</strong>
                <Show when={props.roomId}>
                  <time>{dateFormat.format(current().ts)}</time>
                </Show>
              </span>
            </div>
          )}
        </Show>
        <div class="lightbox-actions">
          <button class="icon-button" type="button" aria-label="Copy image" title="Copy image" onClick={copy}>
            <Show when={copied()} fallback={<Copy size={19} />}>
              <Check size={19} />
            </Show>
          </button>
          <button
            class="icon-button"
            type="button"
            aria-label="Download"
            title="Download"
            onClick={() => download(content())}
          >
            <Download size={20} />
          </button>
          <button class="icon-button" type="button" aria-label="Close" title="Close" onClick={close}>
            <X size={22} />
          </button>
        </div>
      </header>
      <div
        class="lightbox-stage"
        classList={{ zoomed: scale() > 1, dragging: dragging() }}
        ref={stage}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <Show when={full() ?? thumb()}>
          {(src) => (
            <img
              ref={image}
              class="lightbox-image"
              classList={{ smooth: smooth() }}
              src={src()}
              alt={String(content().body ?? "")}
              draggable={false}
              style={{
                width: `${size().width}px`,
                height: `${size().height}px`,
                transform: `translate(${offset().x}px, ${offset().y + swipe()}px) scale(${scale()})`,
              }}
            />
          )}
        </Show>
        <Show when={index() > 0}>
          <button
            class="lightbox-step previous"
            type="button"
            aria-label="Previous image"
            onClick={() => step(-1)}
          >
            <ChevronLeft size={26} />
          </button>
        </Show>
        <Show when={index() >= 0 && index() < images().length - 1}>
          <button class="lightbox-step next" type="button" aria-label="Next image" onClick={() => step(1)}>
            <ChevronRight size={26} />
          </button>
        </Show>
      </div>
    </div>
  );
}

export function Lightbox(props: { roomId: string }) {
  return (
    <Show when={viewing()?.roomId === props.roomId && viewing()}>
      {(current) => (
        <Portal>
          <Viewer roomId={current().roomId} eventId={current().eventId} events={current().events} />
        </Portal>
      )}
    </Show>
  );
}
