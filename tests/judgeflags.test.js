// Judge problem flags and NDCA proficiency scores. Run: node tests/judgeflags.test.js
const assert = require("assert");
const C = require("../public/judge-checks.js");
const J = require("../judging");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };

t("band labels follow NDCA ranges", () => {
  assert.strictEqual(C.band(90), "Room for Improvement");
  assert.strictEqual(C.band(93), "Room for Improvement");
  assert.strictEqual(C.band(94), "Well Done");
  assert.strictEqual(C.band(96), "Well Done");
  assert.strictEqual(C.band(97), "Excellent");
  assert.strictEqual(C.band(99), "Excellent");
  assert.strictEqual(C.band(89), "");
  assert.strictEqual(C.band(100), "");
  assert.strictEqual(C.band(null), "");
});
t("isScore accepts whole numbers 90–99 only", () => {
  for (const v of [90, 95, 99, "94"]) assert.ok(C.isScore(v), String(v));
  for (const v of [89, 100, 94.5, "", null, undefined, "abc", true]) assert.ok(!C.isScore(v), String(v));
});
t("average rounds to one decimal and bands the rounded average", () => {
  assert.deepStrictEqual(C.average([93, 94]), { avg: 93.5, band: "Well Done", n: 2 });
  assert.deepStrictEqual(C.average([92, 93, 93]), { avg: 92.7, band: "Room for Improvement", n: 3 });
  assert.deepStrictEqual(C.average([97, 98, 96]), { avg: 97, band: "Excellent", n: 3 });
  assert.deepStrictEqual(C.average([95, 120, "x"]), { avg: 95, band: "Well Done", n: 1 });
  assert.strictEqual(C.average([]), null);
});

const semi = { round: { type: "semi", recall: 3 }, dances: null, cats: [{ key: "Open · Gold", couples: [{ num: "1" }, { num: "2" }, { num: "3" }, { num: "4" }, { num: "5" }] }] };
const fin = { round: { type: "final" }, dances: null, cats: [{ key: "Closed · Bronze", couples: [{ num: "1" }, { num: "2" }, { num: "3" }] }] };
const types = (ps) => ps.map((p) => p.type).sort();
t("recall count: too few and too many, not blocking", () => {
  let ps = C.sheetProblems(semi, { "Open · Gold": { recalls: ["1", "2"] } });
  assert.deepStrictEqual(types(ps), ["recall-count"]); assert.ok(!ps[0].block); assert.match(ps[0].text, /2 recalled\. This heat asks for 3/);
  ps = C.sheetProblems(semi, { "Open · Gold": { recalls: ["1", "2", "3", "4"] } });
  assert.deepStrictEqual(types(ps), ["recall-count"]);
  assert.deepStrictEqual(C.sheetProblems(semi, { "Open · Gold": { recalls: ["1", "2", "3"] } }), []);
  assert.deepStrictEqual(C.sheetProblems(semi, {}), [], "nothing marked yet: quiet while marking");
  assert.deepStrictEqual(types(C.sheetProblems(semi, {}, { final: true })), ["recall-count"]);
});
t("placements: incomplete and duplicated block submit", () => {
  let ps = C.sheetProblems(fin, { "Closed · Bronze": { places: ["2", "1"] } }, { final: true });
  assert.deepStrictEqual(types(ps), ["places-missing"]); assert.ok(ps[0].block); assert.match(ps[0].text, /2 of 3 placed\. Missing #3/);
  ps = C.sheetProblems(fin, { "Closed · Bronze": { places: ["2", "1", "2", "3"] } }, { final: true });
  assert.deepStrictEqual(types(ps), ["places-dup"]); assert.match(ps[0].text, /#2 placed more than once/);
});
t("numbers not in the heat, scratched or in another category", () => {
  const two = { round: { type: "final" }, dances: null, cats: [fin.cats[0], { key: "Open · Silver", couples: [{ num: "8" }, { num: "9" }] }] };
  const ps = C.sheetProblems(two, { "Closed · Bronze": { places: ["1", "2", "3", "77", "8", "6"] }, "Open · Silver": { places: ["8", "9"] } }, { final: true, scratched: ["6"] });
  assert.deepStrictEqual(types(ps), ["not-in-heat", "not-in-heat", "scratched"]);
  assert.ok(ps.some((p) => /#77 isn't in this heat/.test(p.text)));
  assert.ok(ps.some((p) => /#8 is in a different category/.test(p.text)));
  assert.ok(ps.some((p) => /#6 is scratched but marked/.test(p.text)));
});
t("scores: required missing and out of range", () => {
  const solo = { round: { type: "final" }, dances: null, cats: [{ key: "Solo", couples: [{ num: "40" }], scores: "required" }] };
  assert.deepStrictEqual(types(C.sheetProblems(solo, {}, { final: true })), ["score-missing"]);
  assert.deepStrictEqual(types(C.sheetProblems(solo, { Solo: { scores: { 40: 101 } } }, { final: true })), ["score-missing", "score-range"]);
  assert.deepStrictEqual(C.sheetProblems(solo, { Solo: { scores: { 40: 96 } } }, { final: true }), []);
  const opt = { round: { type: "final" }, dances: null, cats: [{ key: "Solo", couples: [{ num: "40" }], scores: "optional" }] };
  assert.deepStrictEqual(C.sheetProblems(opt, {}, { final: true }), [], "optional scores can be left blank");
});

// Heat-level problems and proficiency results through judging.heatResult
const mk = () => ({
  pros: [{ id: "p1", name: "Pro" }], students: [],
  judges: [{ id: "j1", name: "Ann" }, { id: "j2", name: "Bo" }, { id: "j3", name: "Cy" }],
  heats: [
    { n: 1, dance: "Waltz", style: "Open", round: { type: "semi", recall: 2 }, entries: [1, 2, 3, 4, 5, 6].map((x) => ({ number: String(x), lead: "L" + x })) },
    { n: 2, dance: "Full Bronze Solo", label: "Solo 3", entries: [{ number: "40", lead: "Solo" }] },
    { n: 3, dance: "Tango", style: "Open", entries: [{ number: "50" }, { number: "51" }, { number: "52", scratched: true }] },
    { n: 4, dance: "Rumba", style: "Open", entries: Array.from({ length: 9 }, (_, i) => ({ number: String(60 + i) })) },
    { n: 5, dance: "Foxtrot", style: "Open", entries: [{ number: "70" }] },
    { n: 6, dance: "Swing", style: "Open", entries: [{ number: "80" }], scores: "off" },
    { n: 7, dance: "Swing", style: "Open", entries: [{ number: "81" }, { number: "82" }], scores: "on" },
  ],
});
const sub = (cats) => ({ submitted: true, at: 1, cats });
t("which heats get scores", () => {
  const d = mk(), H = (n) => d.heats.find((h) => h.n === n);
  assert.strictEqual(J.scoreModeOf(H(2)), "all", "solo heat");
  assert.strictEqual(J.scoreModeOf({ dance: "Waltz", label: "Heat 9" }), "single");
  assert.strictEqual(J.scoreModeOf({ dance: "Bronze Proficiency Waltz" }), "all");
  assert.strictEqual(J.scoreModeOf({ dance: "Smooth Championship (W, T, F)" }), "none");
  assert.strictEqual(J.scoreModeOf(H(6)), "none"); assert.strictEqual(J.scoreModeOf(H(7)), "all");
  assert.deepStrictEqual(J.judgeCats(d, H(5)).map((c) => c.scores), ["optional"]);
  assert.deepStrictEqual(J.judgeCats(d, H(1)).map((c) => c.scores), [null]);
});
t("semi: wrong recall count, under-half target, tie at cutoff, waiting", () => {
  const d = mk(), h = d.heats[0], cat = J.categories(d, h)[0].key;
  const rec = { judges: { j1: sub({ [cat]: { recalls: ["1", "2", "3"] } }), j2: sub({ [cat]: { recalls: ["3", "4"] } }) } };
  const r = J.heatResult(d, h, rec), ty = r.problems.map((p) => p.type);
  assert.deepStrictEqual(ty, ["recall-count", "recall-under-half", "tie-at-cutoff", "waiting"]);
  assert.match(r.problems[0].text, /^J1 Ann · .*3 recalled\. This heat asks for 2/);
  assert.match(r.problems[1].text, /recalling 2 of 6 couples is under half/);
  assert.match(r.problems[3].text, /Waiting on 1 of 3 judges: Cy/);
});
t("final: scratched mark, missing placement and more than 8", () => {
  const d = mk(), h3 = d.heats[2], c3 = J.categories(d, h3)[0].key;
  let r = J.heatResult(d, h3, { judges: { j1: sub({ [c3]: { places: ["50", "52", "51"] } }), j2: sub({ [c3]: { places: ["50"] } }), j3: sub({ [c3]: { places: ["51", "50"] } }) } });
  const ty = r.problems.map((p) => p.type);
  assert.ok(ty.includes("scratched")); assert.ok(ty.includes("places-missing"));
  const h4 = d.heats[3], c4 = J.categories(d, h4)[0].key;
  r = J.heatResult(d, h4, { judges: { j1: sub({ [c4]: { places: h4.entries.map((e) => e.number) } }) } });
  assert.ok(r.problems.some((p) => p.type === "final-over-8"));
  r = J.heatResult(d, h4, undefined);
  assert.ok(!r.problems.some((p) => p.type === "final-over-8"), "only flagged once the heat is being judged");
});
t("solo: scores per judge, average, band and outstanding", () => {
  const d = mk(), h = d.heats[1], cat = J.categories(d, h)[0].key;
  const r = J.heatResult(d, h, { judges: { j1: sub({ [cat]: { scores: { 40: 95 } } }), j2: sub({ [cat]: { scores: { 40: 97 } } }) } });
  assert.strictEqual(r.needsMarks, true); assert.deepStrictEqual(r.outstanding, ["Cy"]);
  const row = r.cats[0].scores[0];
  assert.deepStrictEqual(row.byJudge, { j1: 95, j2: 97 }); assert.strictEqual(row.avg, 96); assert.strictEqual(row.band, "Well Done");
  assert.strictEqual(r.cats[0].result[0].place, 1, "lone couple is the de facto winner");
  assert.ok(!r.problems.some((p) => p.type === "single-no-first"));
});
t("optional single-couple scores do not make judges outstanding", () => {
  const d = mk(), r = J.heatResult(d, d.heats[4], undefined);
  assert.strictEqual(r.needsMarks, false); assert.deepStrictEqual(r.outstanding, []); assert.strictEqual(r.scored, true);
});
console.log(n + " tests passed");
