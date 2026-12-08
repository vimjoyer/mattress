import { fitsAny, nextStage, pickFlow, termsPolicies } from "./register.ts";

const flow = (...stages: string[]) => ({ stages });

const cases: { name: string; result: unknown; expected: unknown }[] = [
  {
    name: "prefers a flow without window stages",
    result: pickFlow([flow("m.login.recaptcha", "m.login.terms"), flow("m.login.registration_token", "m.login.terms")], {
      token: true,
      email: false,
    }),
    expected: flow("m.login.registration_token", "m.login.terms"),
  },
  {
    name: "an email without a token picks the email flow",
    result: pickFlow(
      [flow("m.login.registration_token", "m.login.terms"), flow("m.login.email.identity", "m.login.terms")],
      { token: false, email: true },
    ),
    expected: flow("m.login.email.identity", "m.login.terms"),
  },
  {
    name: "a filled token picks the token flow",
    result: pickFlow([flow("m.login.email.identity"), flow("m.login.registration_token")], { token: true, email: false }),
    expected: flow("m.login.registration_token"),
  },
  {
    name: "a filled optional email picks the email flow",
    result: pickFlow([flow("m.login.dummy"), flow("m.login.email.identity")], { token: false, email: true }),
    expected: flow("m.login.email.identity"),
  },
  {
    name: "either a token or an email fits",
    result: [false, true].map((token) =>
      fitsAny([flow("m.login.registration_token"), flow("m.login.email.identity")], { token, email: false }),
    ),
    expected: [false, true],
  },
  {
    name: "prefers the shorter flow among equals",
    result: pickFlow([flow("m.login.registration_token", "m.login.dummy"), flow("m.login.dummy")]),
    expected: flow("m.login.dummy"),
  },
  {
    name: "falls back to a flow with window stages",
    result: pickFlow([flow("m.login.email.identity"), flow("m.login.recaptcha", "m.login.email.identity")]),
    expected: flow("m.login.email.identity"),
  },
  {
    name: "skips application service flows",
    result: pickFlow([flow("m.login.application_service")]),
    expected: undefined,
  },
  {
    name: "no flows means none to pick",
    result: pickFlow([]),
    expected: undefined,
  },
  {
    name: "next stage skips completed ones",
    result: nextStage(flow("m.login.registration_token", "m.login.terms"), ["m.login.registration_token"]),
    expected: "m.login.terms",
  },
  {
    name: "policies pick the reader's language, then English",
    result: termsPolicies(
      {
        "m.login.terms": {
          policies: {
            privacy: {
              version: "1",
              en: { name: "Privacy", url: "https://x/privacy" },
              de: { name: "Datenschutz", url: "https://x/datenschutz" },
            },
            terms: { version: "2", en: { name: "Terms", url: "https://x/terms" } },
          },
        },
      },
      "de-DE",
    ),
    expected: [
      { name: "Datenschutz", url: "https://x/datenschutz" },
      { name: "Terms", url: "https://x/terms" },
    ],
  },
  {
    name: "stray values among policies are skipped",
    result: termsPolicies(
      { "m.login.terms": { policies: { privacy: { en: { name: "Privacy", url: "https://x/privacy" } }, version: "latest" } } },
      "en",
    ),
    expected: [{ name: "Privacy", url: "https://x/privacy" }],
  },
  {
    name: "policies without a url are dropped",
    result: termsPolicies({ "m.login.terms": { policies: { a: { version: "1", en: { name: "A" } } } } }, "en"),
    expected: [],
  },
];

let failed = 0;
for (const test of cases) {
  const ok = JSON.stringify(test.result) === JSON.stringify(test.expected);
  console.log(`${ok ? "ok  " : "FAIL"} ${test.name}${ok ? "" : `\n    got ${JSON.stringify(test.result)}`}`);
  if (!ok) failed++;
}
if (failed) throw new Error(`${failed} registration tests failed`);
