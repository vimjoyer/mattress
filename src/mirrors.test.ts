import { domain, rewriteLinks } from "./mirrors.ts";

const rules = [{ site: "a.test", mirror: "b.test" }, { site: "b.test", mirror: "c.test" }];
const link = "https://a.test/path?q=one%20two&lang=uk#here";
const expected = link.replace("a.test", "b.test");
if (rewriteLinks(link, []) !== link) throw new Error("Rewrote with no rules");
if (domain(" HTTPS://A.TEST/ ") !== "a.test") throw new Error("Domain normalization failed");
for (const bad of ["a.test/path", "a.test:80", "x@a.test", "*.a.test", "a..test", "javascript:bad", "a.test?x"]) {
  if (domain(bad)) throw new Error("Accepted " + bad);
}
for (const text of [
  "https://a.test.evil/path https://sub.a.test/ https://a.test@evil.test/x",
  "https://a.test:9000/ https://other.test/?x=https://a.test/file",
  "> " + link, "`" + link + "`", "```md\n" + link + "\n```", "~~~\n" + link + "\n~~~",
]) if (rewriteLinks(text, rules) !== text) throw new Error("Changed protected text " + text);
const text = `[link](${link}) and \`${link}\` then http://B.test.\n${link}`;
if (rewriteLinks(text, rules) !== `[link](${expected}) and \`${link}\` then http://c.test.\n${expected}`)
  throw new Error("Incorrect host, path, markup or cascading rewrite");
console.log("ok  link mirrors change only exact hosts outside code and quotes");
