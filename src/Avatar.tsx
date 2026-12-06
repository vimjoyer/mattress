import { createResource, Show } from "solid-js";
import { colorFor } from "./colors";
import { mediaUrl } from "./matrix/media";
import { PresenceDot } from "./Presence";
import { animatedEmoji } from "./settings";
import "./Avatar.css";

const segmenter = "Segmenter" in Intl ? new Intl.Segmenter() : undefined;

const initial = (name: string) => {
  const text = name.replace(/^[@#!+]/, "");
  return (segmenter?.segment(text).containing(0)?.segment ?? [...text][0])?.toUpperCase() ?? "?";
};

export function Avatar(props: {
  id: string;
  name: string;
  mxc?: string;
  size: number;
  square?: boolean;
  presence?: string;
}) {
  const [url] = createResource(
    () => (props.mxc ? { mxc: props.mxc, size: props.size, animated: animatedEmoji() } : undefined),
    ({ mxc, size, animated }) => mediaUrl(mxc, Math.min(size * 2, 512), "crop", animated),
  );

  const avatar = () => (
    <span
      class="avatar"
      classList={{ square: props.square }}
      style={{ "--size": `${props.size}px`, "--tint": colorFor(props.id) }}
      aria-hidden="true"
    >
      <Show when={url()} fallback={initial(props.name)}>
        {(src) => <img src={src()} alt="" draggable={false} />}
      </Show>
    </span>
  );

  return (
    <Show when={props.presence} fallback={avatar()}>
      <span class="avatar-presence" style={{ "--size": `${props.size}px` }}>
        {avatar()}
        <PresenceDot userId={props.presence!} />
      </span>
    </Show>
  );
}
