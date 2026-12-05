import { createMemo, createSignal, For, Show } from "solid-js";
import { emojiStyle } from "./settings";
import "./Twemoji.css";

const sequence = /\p{RGI_Emoji}\uFE0F?/v;
const sequences = /(\p{RGI_Emoji}\uFE0F?)/v;
const broken = new Set<string>();

export const emojiOnly = /^(\p{RGI_Emoji}|\uFE0F|\s){1,40}$/v;

const twemojiName = (emoji: string) =>
  [...(emoji.includes("\u200D") ? emoji : emoji.replace(/\uFE0F/g, ""))]
    .map((char) => char.codePointAt(0)!.toString(16))
    .join("-");

const urlOf = (emoji: string) => `${import.meta.env.BASE_URL}twemoji/${twemojiName(emoji)}.svg`;

function image(emoji: string) {
  const url = urlOf(emoji);
  if (broken.has(url)) return emoji;
  const element = document.createElement("img");
  element.className = "twemoji";
  element.src = url;
  element.alt = emoji;
  element.draggable = false;
  element.loading = "lazy";
  element.decoding = "async";
  element.onerror = () => {
    broken.add(url);
    element.replaceWith(emoji);
  };
  return element;
}

export function emojify(root: Node) {
  if (emojiStyle() !== "twemoji") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    if (!sequence.test(node.data) || node.parentElement?.closest("code, pre")) continue;
    node.replaceWith(...node.data.split(sequences).flatMap((part, index) => (index % 2 ? [image(part)] : part ? [part] : [])));
  }
}

export function Emoji(props: { emoji: string }) {
  const [failed, setFailed] = createSignal<string>();
  const url = () => urlOf(props.emoji);
  return (
    <Show when={emojiStyle() === "twemoji" && failed() !== url() && !broken.has(url())} fallback={props.emoji}>
      <img
        class="twemoji"
        src={url()}
        alt={props.emoji}
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => {
          broken.add(url());
          setFailed(url());
        }}
      />
    </Show>
  );
}

export function EmojiText(props: { text: string }) {
  const parts = createMemo(() =>
    props.text
      .split(sequences)
      .map((text, index) => ({ text, emoji: index % 2 === 1 }))
      .filter((part) => part.text),
  );
  return (
    <Show when={emojiStyle() === "twemoji" && sequence.test(props.text)} fallback={props.text}>
      <For each={parts()}>{(part) => (part.emoji ? <Emoji emoji={part.text} /> : part.text)}</For>
    </Show>
  );
}
