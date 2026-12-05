import { createMemo, createSignal, For, Show } from "solid-js";
import { ExternalLink, MapPin } from "lucide-solid";
import { externalEmbeds } from "./settings";
import { observeVisible } from "./visible";
import "./Location.css";

type Content = Record<string, any>;

const zoom = 15;
const tile = 256;
const span = { x: 1, y: 1 };
const coordinateFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 5 });

export const locationOf = (content: Content) => {
  const uri = String(content["m.location"]?.uri ?? content.geo_uri ?? "");
  const match = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(uri);
  if (!match) return undefined;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat, lon } : undefined;
};

const project = (lat: number, lon: number) => {
  const size = tile * 2 ** zoom;
  const radians = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * size,
  };
};

export function LocationCard(props: { content: Content }) {
  const [near, setNear] = createSignal(false);
  const point = () => locationOf(props.content)!;
  const tiles = createMemo(() => {
    const { x, y } = project(point().lat, point().lon);
    const count = 2 ** zoom;
    const column = Math.floor(x / tile);
    const row = Math.floor(y / tile);
    return Array.from({ length: (span.x * 2 + 1) * (span.y * 2 + 1) }, (_, index) => {
      const tx = column - span.x + (index % (span.x * 2 + 1));
      const ty = row - span.y + Math.floor(index / (span.x * 2 + 1));
      return {
        src: `https://tile.openstreetmap.org/${zoom}/${((tx % count) + count) % count}/${ty}.png`,
        left: tx * tile - x,
        top: ty * tile - y,
        valid: ty >= 0 && ty < count,
      };
    }).filter((entry) => entry.valid);
  });
  const link = () =>
    `https://www.openstreetmap.org/?mlat=${point().lat}&mlon=${point().lon}#map=16/${point().lat}/${point().lon}`;
  const label = () =>
    String(props.content["m.location"]?.description || props.content.body || "Shared location").replace(
      /^Location was shared at geo:.*$/,
      "Shared location",
    );
  return (
    <a class="location" href={link()} target="_blank" rel="noreferrer noopener">
      <Show when={externalEmbeds()}>
        <span
          class="location-map"
          ref={(element) => observeVisible(element, (visible) => visible && setNear(true), "800px 0px")}
        >
          <Show when={near()}>
            <For each={tiles()}>
              {(entry) => (
                <img
                  src={entry.src}
                  alt=""
                  draggable={false}
                  style={{ left: `calc(50% + ${entry.left}px)`, top: `calc(50% + ${entry.top}px)` }}
                />
              )}
            </For>
          </Show>
          <span class="location-pin">
            <MapPin size={30} fill="currentColor" />
          </span>
          <span class="location-credit">© OpenStreetMap</span>
        </span>
      </Show>
      <span class="location-text">
        <span class="location-label">{label()}</span>
        <span class="location-coordinates">
          {coordinateFormat.format(point().lat)}, {coordinateFormat.format(point().lon)}
        </span>
        <ExternalLink size={15} />
      </span>
    </a>
  );
}
