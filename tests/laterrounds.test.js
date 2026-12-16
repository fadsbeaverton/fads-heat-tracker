// Later rounds scheduled in Comp Manager (later_rounds) make a heat a recall round. Run: node tests/laterrounds.test.js
const assert = require("assert");
const J = require("../judging");
const R = require("../recalls");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const E = (k) => Array.from({ length: k }, (_, i) => ({ number: String(i + 1) }));
const H = (k, extra) => Object.assign({ n: 1, dance: "American Smooth Championships (W/T/F/VW)", style: "", label: "Heat 637", day: "Thursday", minute: 100, time: "9:56 PM", entries: E(k) }, extra || {});

t("a heat with one later round and no round in its style is a semi-final", () => {
  assert.deepStrictEqual(J.roundOf(H(13, { laterRounds: ["Thursday 10:26 PM"] })), { type: "semi", recall: 7, auto: "semi" });
  assert.deepStrictEqual(J.roundOf(H(13, { later: ["Thursday 10:26 PM"] })), { type: "semi", recall: 7, auto: "semi" }, "before recall spots are inserted");
  assert.strictEqual(J.roundOf(H(13)).type, "final");
  assert.strictEqual(J.roundOf(H(13, { laterRounds: ["", " "] })).type, "final", "blank later rounds do not count");
});
t("two or more later rounds make a quarter-final; style/label quarter wins", () => {
  assert.deepStrictEqual(J.roundOf(H(18, { laterRounds: ["a", "b"] })), { type: "semi", recall: 12, auto: "quarter" });
  assert.strictEqual(J.roundOf(H(31, { laterRounds: ["a", "b", "c"] })).auto, "quarter");
  assert.strictEqual(J.roundOf(H(15, { style: "Quarter-final Round", laterRounds: ["a", "b"] })).auto, "quarter");
  assert.strictEqual(J.roundOf(H(10, { style: "Semi-final Round", laterRounds: ["a"] })).auto, "semi");
  assert.strictEqual(J.roundOf(H(10, { style: "Semi-final Round", laterRounds: ["a", "b"] })).auto, "semi", "style semi kept");
});
t("Setup override wins; recall spots never become rounds", () => {
  assert.strictEqual(J.roundOf(H(13, { laterRounds: ["a"], roundFinal: true })).type, "final");
  assert.deepStrictEqual(J.roundOf(H(13, { laterRounds: ["a"], round: { type: "semi", recall: 5 } })), { type: "semi", recall: 5 });
  assert.strictEqual(J.roundOf(H(0, { laterRounds: ["a"], recall: true, entries: [] })).type, "final");
});
t("inserting recall spots keeps the later-round times as laterRounds", () => {
  const d = { heats: [H(13, { n: 1, later: ["Thursday 10:26 PM"] }), H(4, { n: 2, label: "Heat 638", minute: 110, time: "10:02 PM" }), H(4, { n: 3, label: "Heat 639", minute: 130, time: "10:30 PM" })] };
  R.insertRecalls(d);
  const h = d.heats.find((x) => x.label === "Heat 637");
  assert.deepStrictEqual(h.laterRounds, ["Thursday 10:26 PM"]);
  assert.strictEqual(h.later, undefined);
  assert.strictEqual(J.roundOf(h).auto, "semi");
  assert.ok(d.heats.some((x) => x.recall), "recall spot inserted");
  assert.ok(d.heats.filter((x) => x.recall).every((x) => J.roundOf(x).type === "final"));
});
t("Setup page uses the same rule", () => {
  const s = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "simple-setup.html"), "utf8");
  assert.ok(s.includes('later >= 2 ? "quarter" : later === 1 ? "semi" : ""'));
});
console.log(n + " tests passed");
