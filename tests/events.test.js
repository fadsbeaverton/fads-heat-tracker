
// Combined championship / scholarship heats are judged per full CompMngr event (with its age/gender prefix).
const assert = require("assert");
const J = require("../judging.js");
const Checks = require("../public/judge-checks.js");
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log("ok " + name); };
const E = (num, level, event) => ({ number: String(num), level, event, lead: "L" + num, follow: "F" + num });
const L1 = "Pro/Am Closed Silver International Ballroom Championships (W/T/F/Q)", SCH = "MIB Closed Silver International Ballroom Scholarship (W/T/F/Q)";
function comp(extra) {
  const entries = [113, 187, 205, 282, 347].map((n) => E(n, L1, "L-S1 " + L1)).concat([233, 356].map((n) => E(n, L1, "L-S3 " + L1)), [571, 678].map((n) => E(n, L1, "G-S1 " + L1)), [650, 752, 773].map((n) => E(n, SCH, "G-A " + SCH)));
  return { judges: [{ id: "j1", name: "A" }, { id: "j2", name: "B" }, { id: "j3", name: "C" }], heats: [Object.assign({ n: 1, label: "Heat 989", dance: "International Ballroom Championships (W/T/F/Q) +1", style: "", entries }, extra || {})] };
}
const keys = (d) => J.judgeCats(d, d.heats[0]).map((c) => [c.key, c.couples.length]);

t("final: one section per full event, 5 / 2 / 2 / 3", () => {
  assert.deepStrictEqual(keys(comp()), [["L-S1 " + L1, 5], ["L-S3 " + L1, 2], ["G-S1 " + L1, 2], ["G-A " + SCH, 3]]);
});
t("without the full event in the data, falls back to the entry level (2 sections)", () => {
  const d = comp(); d.heats[0].entries.forEach((e) => delete e.event);
  assert.deepStrictEqual(keys(d).map((k) => k[1]), [9, 3]);
});
t("non-championship heats keep their categories", () => {
  const d = comp({ dance: "Waltz" });
  assert.deepStrictEqual(keys(d), [["Closed", 12]]);
});
t("final results and skating are per event: places 1-5, 1-2, 1-2, 1-3", () => {
  const d = comp(), h = d.heats[0], dances = J.dancesOf(h);
  const judges = {};
  for (const j of d.judges) {
    const cats = {};
    for (const c of J.judgeCats(d, h)) { cats[c.key] = { dances: {} }; for (const dn of dances) cats[c.key].dances[dn] = { places: c.couples.map((x) => x.num) }; }
    judges[j.id] = { submitted: true, at: 1, cats };
  }
  const r = J.heatResult(d, h, { judges });
  assert.strictEqual(r.cats.length, 4);
  for (const c of r.cats) {
    const n = c.couples.length;
    assert.deepStrictEqual(c.overall.rows.map((x) => x.place).sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1), c.key);
    for (const pd of c.dances) assert.deepStrictEqual(pd.result.map((x) => x.place).sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
  }
});
t("judge checks: placements validated per event", () => {
  const d = comp(), h = d.heats[0], cats = J.judgeCats(d, h), dances = J.dancesOf(h);
  const sheet = { round: J.roundOf(h), dances, cats };
  const m = {};
  for (const c of cats) { m[c.key] = { dances: {} }; for (const dn of dances) m[c.key].dances[dn] = { places: c.couples.map((x) => x.num) }; }
  assert.deepStrictEqual(Checks.sheetProblems(sheet, m, { final: true }), []);
  m[cats[0].key].dances.Waltz.places = m[cats[0].key].dances.Waltz.places.slice(0, 4);
  const ps = Checks.sheetProblems(sheet, m, { final: true });
  assert.ok(ps.some((p) => p.block && p.text.startsWith("L-S1 ") && /4 of 5 placed/.test(p.text)));
});
t("marks saved under the old names still count when they map to one event", () => {
  const d = comp(), h = d.heats[0];
  const lg = J.legacyEventKeys(d, h);
  assert.strictEqual(lg.get(SCH), "G-A " + SCH);
  assert.strictEqual(lg.has(L1), false); // the level without prefix covers three events: cannot be split
  assert.strictEqual(lg.has("Closed"), false);
});
t("recall round: recall count per event", () => {
  const d = comp({ laterRounds: ["Saturday 1:00 PM"] });
  const h = d.heats[0];
  assert.strictEqual(J.roundOf(h).type, "semi");
  const cats = J.judgeCats(d, h);
  for (const c of cats) { const n = c.couples.length; assert.strictEqual(c.recall, Math.min(n, J.defaultRecallN(n, J.roundOf(h).auto || "semi"))); }
  const dances = J.dancesOf(h), judges = {};
  for (const j of d.judges) { const m = {}; for (const c of cats) { m[c.key] = { dances: {} }; for (const dn of dances) m[c.key].dances[dn] = { recalls: c.couples.slice(0, c.recall).map((x) => x.num) }; } judges[j.id] = { submitted: true, at: 1, cats: m }; }
  const r = J.heatResult(d, h, { judges });
  r.cats.forEach((c, i) => { assert.strictEqual(c.recall.target, cats[i].recall); assert.strictEqual(c.recall.rows.filter((x) => x.recalled).length, cats[i].recall); });
  const sheet = { round: J.roundOf(h), dances, cats };
  const m = judges.j1.cats; m[cats[1].key].dances[dances[0]].recalls = [];
  assert.ok(Checks.sheetProblems(sheet, m, { final: true }).some((p) => p.type === "recall-count" && p.text.startsWith(cats[1].key)));
});
t("over-8 final warning is per event", () => {
  const d = comp(), h = d.heats[0];
  const sub = { judges: { j1: { submitted: true, at: 1, cats: {} } } };
  assert.ok(!J.heatResult(d, h, sub).problems.some((p) => p.type === "final-over-8"));
  for (let i = 0; i < 4; i++) h.entries.push(E(900 + i, L1, "L-S1 " + L1));
  const ps = J.heatResult(d, h, sub).problems.filter((p) => p.type === "final-over-8");
  assert.strictEqual(ps.length, 1); assert.ok(ps[0].text.startsWith("L-S1 ") && /9 couples/.test(ps[0].text));
});
console.log(pass + " tests passed");
