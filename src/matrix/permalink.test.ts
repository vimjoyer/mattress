import { viaQuery, viaServers } from "./permalink.ts";

const cases: { name: string; result: unknown; expected: unknown }[] = [
  {
    name: "the highest power server comes first, then the most popular",
    result: viaServers(["@a:big.org", "@b:big.org", "@c:big.org", "@admin:small.org", "@d:mid.org", "@e:mid.org"], {
      "@admin:small.org": 100,
    }),
    expected: ["small.org", "big.org", "mid.org"],
  },
  {
    name: "keeps at most three servers",
    result: viaServers(["@a:one.org", "@b:two.org", "@c:three.org", "@d:four.org"]),
    expected: ["one.org", "two.org", "three.org"],
  },
  {
    name: "a power level below 50 does not lead",
    result: viaServers(["@a:big.org", "@b:big.org", "@mod:small.org"], { "@mod:small.org": 20 }),
    expected: ["big.org", "small.org"],
  },
  {
    name: "skips ip literals",
    result: viaServers(["@a:1.2.3.4", "@b:[::1]:8448", "@c:10.0.0.1:8448", "@d:example.org:8448"], { "@a:1.2.3.4": 100 }),
    expected: ["example.org:8448"],
  },
  {
    name: "builds the query",
    result: [viaQuery(["matrix.org", "example.org:8448"]), viaQuery([])],
    expected: ["?via=matrix.org&via=example.org%3A8448", ""],
  },
];

let failed = 0;
for (const test of cases) {
  const ok = JSON.stringify(test.result) === JSON.stringify(test.expected);
  console.log(`${ok ? "ok  " : "FAIL"} ${test.name}${ok ? "" : `\n    got ${JSON.stringify(test.result)}`}`);
  if (!ok) failed++;
}
if (failed) throw new Error(`${failed} permalink tests failed`);
