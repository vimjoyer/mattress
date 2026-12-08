type SpaceChild = { content?: { order?: unknown } };

const orderOf = (child: SpaceChild) => {
  const order = child.content?.order;
  return typeof order === "string" && /^[\x20-\x7e]{1,50}$/.test(order) ? order : undefined;
};

export function bySpaceOrder(a: SpaceChild, b: SpaceChild) {
  const first = orderOf(a);
  const second = orderOf(b);
  if (first === second) return 0;
  if (first === undefined) return 1;
  if (second === undefined) return -1;
  return first < second ? -1 : 1;
}
