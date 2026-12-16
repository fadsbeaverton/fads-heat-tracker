// Automatic recall rounds from "Semi-final Round" / "Quarter-final Round". Run: node tests/autorecall.test.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const J = require("../judging");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const E = (k, scratch) => Array.from({ length: k }, (_, i) => ({ number: String(i + 1), scratched: scratch && i < scratch }));
const H = (style, k, extra) => Object.assign({ n: 1, dance: "Cha Cha", style, label: "Heat 1", entries: E(k) }, extra || {});

t("Semi-final Round in style or label becomes a recall round; other heats stay finals", () => {
  assert.deepStrictEqual(J.roundOf(H("Semi-final Round", 10)), { type: "semi", recall: 6, auto: "semi" });
  assert.strictEqual(J.roundOf(H("", 10, { label: "Semifinal Round" })).type, "semi");
  assert.strictEqual(J.roundOf(H("Quarter-final Round", 15)).auto, "quarter");
  assert.strictEqual(J.roundOf(H("Final Round", 6)).type, "final");
  assert.strictEqual(J.roundOf(H("", 6)).type, "final");
  assert.strictEqual(J.roundOf(H("Semi-final Round", 10, { recall: true })).type, "final", "inserted recall spots are not rounds");
});
t("semi default: 6, or half if more, capped at 8", () => {
  const r = (k) => J.roundOf(H("Semi-final Round", k)).recall;
  assert.deepStrictEqual([3, 7, 12, 13, 16, 17].map(r), [3, 6, 6, 7, 8, 8]);
});
t("quarter default: 12 to fill a semi, or half if more; scratches not counted", () => {
  const r = (k) => J.roundOf(H("Quarter-final Round", k)).recall;
  assert.deepStrictEqual([14, 15, 23, 30].map(r), [12, 12, 12, 15]);
  const h = H("Semi-final Round", 16, { entries: E(16, 3) });
  assert.strictEqual(J.roundOf(h).recall, 7, "13 couples left: half is 7");
});
t("Setup override wins over automatic", () => {
  assert.deepStrictEqual(J.roundOf(H("Semi-final Round", 10, { roundFinal: true })), { type: "final" });
  assert.deepStrictEqual(J.roundOf(H("Semi-final Round", 10, { round: { type: "semi", recall: 4 } })), { type: "semi", recall: 4 });
  assert.deepStrictEqual(J.roundOf(H("", 10, { round: { type: "semi", recall: 5 } })), { type: "semi", recall: 5 });
  assert.strictEqual(J.roundKey(H("Semi-final Round", 10)), "1:semi");
});
t("flags: defaults never recall under half except a semi over 16 couples; auto semis are not flagged as finals over 8", () => {
  const d = (h) => ({ heats: [h], judges: [{ id: "j1", name: "A" }] });
  const probs = (h, rec) => J.heatProblems(d(h), h, rec || { judges: {} }).map((p) => p.type);
  for (const k of [7, 12, 16]) assert.ok(!probs(H("Semi-final Round", k)).includes("recall-under-half"), "semi " + k);
  assert.ok(probs(H("Semi-final Round", 17)).includes("recall-under-half"), "17 couples: default 8 is under half");
  for (const k of [14, 23, 30]) assert.ok(!probs(H("Quarter-final Round", k)).includes("recall-under-half"), "quarter " + k);
  const big = H("Semi-final Round", 12);
  assert.ok(!probs(big, { judges: { j1: { submitted: true, cats: {} } } }).includes("final-over-8"));
  assert.ok(probs(H("Semi-final Round", 12, { roundFinal: true }), { judges: { j1: { submitted: true, cats: {} } } }).includes("final-over-8"), "overridden to Final: flagged");
});
t("Setup actions store and clear overrides; merge import keeps them, replace import resets to automatic", () => {
  const S = require("../comp-store");
  const d = { students: [], pros: [], entries: [], heats: [Object.assign(H("Semi-final Round", 10), { n: 5 }), Object.assign(H("Quarter-final Round", 15), { n: 6 })] };
  S.apply(d, { action: "update-heat", n: 5, round: "final" });
  assert.strictEqual(d.heats.find((h) => h.n === 5).roundFinal, true); assert.strictEqual(J.roundOf(d.heats.find((h) => h.n === 5)).type, "final");
  S.apply(d, { action: "update-heat", n: 5, round: "auto" });
  assert.ok(!d.heats.find((h) => h.n === 5).roundFinal); assert.strictEqual(J.roundOf(d.heats.find((h) => h.n === 5)).auto, "semi");
  S.apply(d, { action: "update-heat", n: 6, round: "semi", recall: 9 });
  assert.strictEqual(J.roundOf(d.heats.find((h) => h.n === 6)).recall, 9);
  S.apply(d, { action: "update-heat", n: 5, round: "final" });
  // Standard import columns (heat, style). The Comp Manager heat-list CSV format is not read as style.
  const csv = "heat,style,dance,student,partner,number\n" +
    [5, 6, 7].map((k) => k + "," + (k === 6 ? "Quarter-final Round" : "Semi-final Round") + ",Cha Cha,Ann " + k + ",Bob " + k + ",10" + k).join("\n") + "\n";
  S.apply(d, { action: "apply-import", csv, mode: "merge" });
  let by = new Map(d.heats.map((h) => [h.n, h]));
  assert.strictEqual(J.roundOf(by.get(5)).type, "final", "merge keeps the Final override");
  assert.strictEqual(J.roundOf(by.get(6)).recall, 9, "merge keeps the Setup recall number");
  S.apply(d, { action: "apply-import", csv, mode: "replace" });
  by = new Map(d.heats.map((h) => [h.n, h]));
  assert.strictEqual(J.roundOf(by.get(5)).auto, "semi", "replace resets to automatic");
  assert.strictEqual(J.roundOf(by.get(6)).auto, "quarter");
  assert.strictEqual(J.roundOf(by.get(6)).recall, 1, "quarter of 1 couple recalls 1");
  assert.strictEqual(J.roundOf(by.get(7)).auto, "semi");
});
console.log(n + " tests passed");
