// Split heats: Ballroom A and B items of one printed heat are one floor heat (floor.js). Run: node tests/floor.test.js
const assert = require("assert");
const F = require("../floor");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };

// 1 Solo | 2-3 Heat 1 A/B | 4 Heat 2 (no ballroom) | 5-6 Heat 3 A/B | 7 Heat 4 Ballroom A only | 8-9 Heat 5 A/B but Thursday | 10-11 Heat 5 A/B Friday (same label, other day) | 12 Heat 6
const H = [
  { label: "Solo 1" },
  { label: "Heat 1", ballroom: "Ballroom A", day: "Wed" }, { label: "Heat 1", ballroom: "Ballroom B", day: "Wed" },
  { label: "Heat 2", day: "Wed" },
  { label: "Heat 3", ballroom: "Ballroom A", day: "Wed" }, { label: "Heat 3", ballroom: "Ballroom B", day: "Wed" },
  { label: "Heat 4", ballroom: "Ballroom A", day: "Wed" },
  { label: "Heat 5", ballroom: "Ballroom A", day: "Thu" }, { label: "Heat 5", ballroom: "Ballroom B", day: "Thu" },
  { label: "Heat 5", ballroom: "Ballroom A", day: "Fri" }, { label: "Heat 5", ballroom: "Ballroom B", day: "Fri" },
  { label: "Heat 6", day: "Fri" },
];
const fl = F.build(H);
const run = (st, actions, breakAt) => actions.map((a) => { st = F.step(fl, st, a, breakAt || (() => false)); return st; });

t("grouping: only consecutive items with the same label, day and a ballroom are one heat", () => {
  assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(fl.start), [1, 2, 2, 4, 5, 5, 7, 8, 8, 10, 10, 12]);
  assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(fl.end), [1, 3, 3, 4, 6, 6, 7, 9, 9, 11, 11, 12]);
  assert.strictEqual(fl.split(2), true); assert.strictEqual(fl.split(3), true);
  assert.strictEqual(fl.split(4), false); assert.strictEqual(fl.split(7), false);
  assert.strictEqual(fl.groups, 8);
  assert.deepStrictEqual(fl.items(3), [2, 3]);
  assert.strictEqual(fl.idx(3), fl.idx(2)); assert.strictEqual(fl.idx(4), fl.idx(2) + 1);
});
t("Next steps by whole heat: the floor always sits on the first ballroom item", () => {
  const r = run({ currentHeat: 1, awardsAfter: null }, ["next", "next", "next", "next", "next", "next", "next", "next", "next"]).map((s) => s.currentHeat);
  assert.deepStrictEqual(r, [2, 4, 5, 7, 8, 10, 12, 12, 12]); // never lands on 3, 6, 9 or 11; clamps on the last heat
});
t("Prev steps back a whole heat, onto the first item", () => {
  const r = run({ currentHeat: 12, awardsAfter: null }, ["prev", "prev", "prev", "prev", "prev", "prev", "prev", "prev", "prev"]).map((s) => s.currentHeat);
  assert.deepStrictEqual(r, [10, 8, 7, 5, 4, 2, 1, 1, 1]);
});
t("a floor saved on the second ballroom item still steps from its whole heat", () => {
  assert.strictEqual(F.step(fl, { currentHeat: 3, awardsAfter: null }, "next", () => false).currentHeat, 4);
  assert.strictEqual(F.step(fl, { currentHeat: 3, awardsAfter: null }, "prev", () => false).currentHeat, 1);
});
t("jump lands on the first item of the heat, whichever ballroom item was named", () => {
  assert.strictEqual(F.jumpTo(fl, 3), 2); assert.strictEqual(F.jumpTo(fl, 2), 2); assert.strictEqual(F.jumpTo(fl, 6), 5);
  assert.strictEqual(F.jumpTo(fl, 4), 4); assert.strictEqual(F.jumpTo(fl, 99), 12); assert.strictEqual(F.jumpTo(fl, 0), 1);
});
t("a break after a split heat comes after its LAST item and steps in and out cleanly", () => {
  const br = (x) => x === 3; // break after item 3 = after Heat 1 (Ballroom B)
  const fwd = run({ currentHeat: 1, awardsAfter: null }, ["next", "next", "next"], br);
  assert.deepStrictEqual(fwd, [{ currentHeat: 2, awardsAfter: null }, { currentHeat: 2, awardsAfter: 3 }, { currentHeat: 4, awardsAfter: null }]);
  const back = run({ currentHeat: 4, awardsAfter: null }, ["prev", "prev", "prev"], br);
  assert.deepStrictEqual(back, [{ currentHeat: 2, awardsAfter: 3 }, { currentHeat: 2, awardsAfter: null }, { currentHeat: 1, awardsAfter: null }]);
});
t("a heat with no ballroom, or a lone ballroom item, steps exactly as before (one item at a time)", () => {
  assert.strictEqual(F.step(fl, { currentHeat: 4, awardsAfter: null }, "next", () => false).currentHeat, 5);
  assert.strictEqual(F.step(fl, { currentHeat: 7, awardsAfter: null }, "next", () => false).currentHeat, 8);
  assert.strictEqual(F.step(fl, { currentHeat: 7, awardsAfter: null }, "prev", () => false).currentHeat, 5);
  assert.strictEqual(F.step(fl, { currentHeat: 5, awardsAfter: null }, "prev", () => false).currentHeat, 4);
});
t("no splits at all: identical to plain +1 / -1 stepping", () => {
  const plain = F.build(Array.from({ length: 6 }, (_, i) => ({ label: "Heat " + (i + 1) })));
  let s = { currentHeat: 1, awardsAfter: null };
  for (let i = 2; i <= 6; i++) { s = F.step(plain, s, "next", () => false); assert.strictEqual(s.currentHeat, i); }
  assert.strictEqual(F.step(plain, s, "next", () => false).currentHeat, 6);
  for (let i = 5; i >= 1; i--) { s = F.step(plain, s, "prev", () => false); assert.strictEqual(s.currentHeat, i); }
});
console.log("ALL FLOOR CHECKS PASSED (" + n + ")");
