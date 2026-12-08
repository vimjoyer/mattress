type SpaceChild = { content?: { order?: unknown } };

export const spaceOrderType = "org.matrix.msc3230.space_order";

const first = 0x20;
const base = 95n;
const longest = 50;

export const validOrder = (order: unknown) =>
  typeof order === "string" && /^[\x20-\x7e]{1,50}$/.test(order) ? order : undefined;

export function byOrder(a: string | undefined, b: string | undefined) {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return a < b ? -1 : 1;
}

export const bySpaceOrder = (a: SpaceChild, b: SpaceChild) =>
  byOrder(validOrder(a.content?.order), validOrder(b.content?.order));

const toNumber = (order: string, length: number) =>
  [...order.padEnd(length, " ")].reduce((total, char) => total * base + BigInt(char.charCodeAt(0) - first), 0n);

const toOrder = (value: bigint, length: number) =>
  Array.from({ length }, (_, index) =>
    String.fromCharCode(first + Number((value / base ** BigInt(length - 1 - index)) % base)),
  ).join("");

function between(lower: string | undefined, upper: string | undefined, count: number) {
  for (let length = Math.max(lower?.length ?? 0, upper?.length ?? 0, 1); length <= longest; length++) {
    const low = lower === undefined ? -1n : toNumber(lower, length);
    const high = upper === undefined ? base ** BigInt(length) : toNumber(upper, length);
    if (high - low <= BigInt(count)) continue;
    const step = (high - low) / BigInt(count + 1);
    return Array.from({ length: count }, (_, index) => toOrder(low + step * BigInt(index + 1), length));
  }
}

export function reorder(orders: (string | undefined)[], from: number, to: number) {
  const others = orders.toSpliced(from, 1);
  const indices = [...orders.keys()].toSpliced(from, 1).toSpliced(to, 0, from);
  const gap = others.includes(undefined) ? others.indexOf(undefined) : others.length;
  const left = Math.min(to, gap);
  const placed = between(others[left - 1], others[to], to - left + 1);
  const start = placed ? left : 0;
  const values = placed ?? between(undefined, undefined, Math.max(to, gap) + 1)!;
  return values.map((order, offset) => ({ index: indices[start + offset]!, order }));
}
