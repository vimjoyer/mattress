import { bySpaceOrder } from "./spaces.ts";

const child = (id: string, order?: unknown) => ({ id, content: { order } });
const sorted = (children: ReturnType<typeof child>[]) => children.toSorted(bySpaceOrder).map((item) => item.id);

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
];

let failed = 0;
for (const test of cases) {
  const ok = JSON.stringify(test.result) === JSON.stringify(test.expected);
  console.log(`${ok ? "ok  " : "FAIL"} ${test.name}${ok ? "" : `\n    got ${JSON.stringify(test.result)}`}`);
  if (!ok) failed++;
}
if (failed) throw new Error(`${failed} space tests failed`);
