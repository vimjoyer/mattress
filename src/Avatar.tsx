import { createResource, Show } from "solid-js";
import { colorFor } from "./colors";
import { mediaUrl } from "./matrix/media";
import "./Avatar.css";

const initial = (name: string) =>
  [...new Intl.Segmenter().segment(name.replace(/^[@#!+]/, ""))][0]?.segment.toUpperCase() ?? "?";

export function Avatar(props: {
  id: string;
  name: string;
  mxc?: string;
  size: number;
  square?: boolean;
}) {
  const [url] = createResource(
    () => (props.mxc ? { mxc: props.mxc, size: props.size } : undefined),
    ({ mxc, size }) => mediaUrl(mxc, Math.min(size * 2, 512)),
  );

  return (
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
}
