// Later rounds become their own spots in the running order (recalls.js). Run: node tests/recalls.test.js
const assert = require("assert");
const R = require("../recalls");
const F = require("../floor");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const mk = () => ({
  heats: [
    { n: 1, label: "Heat 1", day: "Wed", minute: 600, time: "10:00 AM", dance: "Waltz", style: "Semi-final Round", entries: [{ lead: "A" }], later: ["Wed 10:03 AM"] },
    { n: 2, label: "Heat 2", day: "Wed", minute: 601, time: "10:01 AM", dance: "Tango", entries: [] },
    { n: 3, label: "Heat 3", day: "Wed", minute: 603, time: "10:03 AM", dance: "Foxtrot", entries: [] },
    { n: 4, label: "Heat 4", ballroom: "Ballroom A", day: "Wed", minute: 604, time: "10:04 AM", dance: "Cha", entries: [], later: ["Wed 10:30 AM"] },
    { n: 5, label: "Heat 4", ballroom: "Ballroom B", day: "Wed", minute: 604, time: "10:04 AM", dance: "Cha", entries: [], later: ["Wed 10:30 AM"] },
    { n: 6, label: "Heat 5", day: "Wed", minute: 640, time: "10:40 AM", dance: "Rumba", style: "Quarter-final Round", entries: [], later: ["Wed 10:50 AM", "Wed 11:10 AM"] },
    { n: 7, label: "Heat 6", day: "Wed", minute: 660, time: "11:00 AM", dance: "Swing", entries: [], later: ["Wed 11:20 AM", "Wed 11:30 AM", "Wed 11:40 AM"] },
    { n: 8, label: "Heat 7", day: "Wed", minute: 670, time: "11:10 AM", dance: "Bolero", entries: [] },
  ],
  breaks: [{ id: "b1", type: "awards", afterHeat: 5, minutes: 10 }],
  events: [{ title: "S1", from: 1, to: 6 }, { title: "S2", from: 7, to: 8 }],
  multis: [{ name: "Champ", heats: [2, 3] }],
});
const labels = (d) => d.heats.map((h) => h.label + (h.ballroom ? " " + h.ballroom[9] : ""));

t("each later round is its own spot, at its time (after heats at the same minute), A/B lists it once", () => {
  const d = mk(), r = R.insertRecalls(d);
  assert.deepStrictEqual(labels(d), ["Heat 1", "Heat 2", "Heat 3", "Heat 1 · Final", "Heat 4 A", "Heat 4 B", "Heat 4 · Recall", "Heat 5", "Heat 5 · Semi-final", "Heat 6", "Heat 7", "Heat 5 · Final", "Heat 6 · Recall 1", "Heat 6 · Recall 2", "Heat 6 · Recall 3"]);
  assert.strictEqual(r.added, 7);
  assert.ok(d.heats.every((h, i) => h.n === i + 1));
  const rc = d.heats.find((h) => h.label === "Heat 1 · Final");
  assert.ok(rc.recall && rc.time === "10:03 AM" && rc.minute === 603 && rc.dance === "Waltz" && Array.isArray(rc.entries) && rc.entries.length === 0);
  assert.strictEqual(rc.of, 1);
  assert.ok(d.heats.every((h) => !h.later), "the old later array is gone");
});
t("a recall at the same minute as a later heat goes after it (Heat 5 final 11:10 follows Heat 7 at 11:10)", () => {
  const d = mk(); R.insertRecalls(d);
  assert.ok(d.heats.findIndex((h) => h.label === "Heat 7") < d.heats.findIndex((h) => h.label === "Heat 5 · Final"));
});
t("a recall at the same minute as a heat goes after that heat", () => {
  const d = mk(); R.insertRecalls(d);
  assert.ok(d.heats.findIndex((h) => h.label === "Heat 3") < d.heats.findIndex((h) => h.label === "Heat 1 · Final"));
});
t("src keeps the old heat number and the map moves old n to new n", () => {
  const d = mk(), r = R.insertRecalls(d);
  assert.deepStrictEqual(r.map.slice(1), [1, 2, 3, 5, 6, 8, 10, 11]);
  for (const h of d.heats.filter((x) => !x.recall)) assert.strictEqual(r.map[h.src], h.n);
  assert.strictEqual(R.fromOld(d.heats, 7), 10); assert.strictEqual(d.heats[R.fromOld(d.heats, 7) - 1].label, "Heat 6");
});
t("breaks, session ranges and multi-dance heats follow the renumbering", () => {
  const d = mk(); R.insertRecalls(d);
  assert.strictEqual(d.breaks[0].afterHeat, 6); // after Heat 4 Ballroom B
  assert.strictEqual(d.heats[d.breaks[0].afterHeat - 1].label, "Heat 4");
  assert.deepStrictEqual(d.events.map((e) => [e.from, e.to]), [[1, 9], [10, 15]]);
  assert.deepStrictEqual(d.multis[0].heats, [2, 3]);
});
t("runs once", () => {
  const d = mk(); R.insertRecalls(d); const before = JSON.stringify(d);
  assert.strictEqual(R.insertRecalls(d), null); assert.strictEqual(JSON.stringify(d), before);
});
t("recall spots are single floor heats; Next/Prev step onto them like any heat", () => {
  const d = mk(); R.insertRecalls(d); const fl = F.build(d.heats), no = () => false;
  assert.strictEqual(fl.groups, 15 - 1); // only Heat 4 A+B is a pair
  let s = { currentHeat: 3, awardsAfter: null };
  s = F.step(fl, s, "next", no); assert.strictEqual(d.heats[s.currentHeat - 1].label, "Heat 1 · Final");
  s = F.step(fl, s, "next", no); assert.strictEqual(d.heats[s.currentHeat - 1].ballroom, "Ballroom A");
  s = F.step(fl, s, "next", no); assert.strictEqual(d.heats[s.currentHeat - 1].label, "Heat 4 · Recall");
  s = F.step(fl, s, "prev", no); assert.strictEqual(s.currentHeat, 5);
});
t("round names come from the data, else Recall / Recall 1..n", () => {
  assert.deepStrictEqual(R.roundNames({ style: "Quarter-final Round" }, 2), ["Semi-final", "Final"]);
  assert.deepStrictEqual(R.roundNames({ style: "Pre Bronze Semi-final Round" }, 1), ["Final"]);
  assert.strictEqual(R.roundNames({ style: "" }, 1), null);
});
console.log("ALL RECALL CHECKS PASSED (" + n + ")");
