export type Address = { target: string; via: string[] };

const roomish = /^[#!][^\s/?]+$/;

const uriKinds: Record<string, string> = { r: "#", roomid: "!" };

function fromLink(text: string): Address | undefined {
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  if (url.protocol === "matrix:") {
    const [kind, id] = url.pathname.split("/");
    const sigil = uriKinds[kind ?? ""];
    return sigil && id ? { target: sigil + decodeURIComponent(id), via: url.searchParams.getAll("via") } : undefined;
  }
  if (url.hostname !== "matrix.to") return undefined;
  const [path = "", query = ""] = url.hash.replace(/^#\/?/, "").split("?");
  const target = decodeURIComponent(path.split("/")[0] ?? "");
  return roomish.test(target) ? { target, via: new URLSearchParams(query).getAll("via") } : undefined;
}

export function parseAddress(input: string): Address | undefined {
  const text = input.trim();
  if (roomish.test(text) && (text.startsWith("!") || text.includes(":"))) return { target: text, via: [] };
  return fromLink(text);
}

export const serverOf = (id: string) => id.slice(id.indexOf(":") + 1);
