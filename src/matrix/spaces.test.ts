import { byOrder, bySpaceOrder, reorder, validOrder } from "./spaces.ts";

const child = (id: string, order?: unknown) => ({ id, content: { order } });
const sorted = (children: ReturnType<typeof child>[]) => children.toSorted(bySpaceOrder).map((item) => item.id);
const move = (orders: (string | undefined)[], from: number, to: number) => {
  const changes = reorder(orders, from, to);
  const next = orders.map((order, index) => changes.find((change) => change.index === index)?.order ?? order);
  const ids = next.map((order, index) => ({ id: "abcde"[index]!, order }));
  return { changes, ids: ids.toSorted((a, b) => byOrder(a.order, b.order)).map((item) => item.id).join("") };
};

const cases: { name: string; result: unknown; expected: unknown }[] = [
  {
    name: "ordered children come first, by order",
    result: sorted([child("a"), child("b", "b"), child("c", "a")]),
    expected: ["c", "b", "a"],
  },
  {
    name: "children without an order keep their place",
    result: sorted([child("c"), child("a"), child("b")]),
    expected: ["c", "a", "b"],
  },
  {
    name: "equal orders keep their place",
    result: sorted([child("b", "x"), child("a", "x")]),
    expected: ["b", "a"],
  },
  {
    name: "ignores invalid orders",
    result: sorted([child("a", 5), child("b", "é"), child("c", "x".repeat(51)), child("d", "z")]),
    expected: ["d", "a", "b", "c"],
  },
  {
    name: "orders unordered spaces up to the drop",
    result: move([undefined, undefined, undefined, undefined], 0, 2).ids,
    expected: "bcad",
  },
  {
    name: "moves only the dragged space between ordered neighbours",
    result: move(["a", "b", "c"], 2, 0),
    expected: { changes: [{ index: 2, order: "@" }], ids: "cab" },
  },
  {
    name: "drops an ordered space after unordered ones",
    result: move(["m", undefined, undefined], 0, 2).ids,
    expected: "bca",
  },
  {
    name: "grows the order when neighbours are close",
    result: move(["a", "a!", "b"], 2, 1).ids,
    expected: "acb",
  },
  {
    name: "renumbers when neighbours share an order",
    result: move(["x", "x", "x"], 2, 1).ids,
    expected: "acb",
  },
  {
    name: "makes short printable orders",
    result: reorder([undefined, undefined, undefined, undefined, undefined], 4, 0).every(
      (change) => validOrder(change.order) && change.order.length === 1,
    ),
    expected: true,
  },
];

let failed = 0;
for (const test of cases) {
  const ok = JSON.stringify(test.result) === JSON.stringify(test.expected);
  console.log(`${ok ? "ok  " : "FAIL"} ${test.name}${ok ? "" : `\n    got ${JSON.stringify(test.result)}`}`);
  if (!ok) failed++;
}
if (failed) throw new Error(`${failed} space tests failed`);
