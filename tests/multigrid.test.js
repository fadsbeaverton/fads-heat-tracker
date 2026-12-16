// Multi-dance detection for the judge page number grid. Run: node tests/multigrid.test.js
const assert = require("assert");
const J = require("../judging");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const H = (n, dance, style, extra) => Object.assign({ n, dance, style: style || "", day: "Wed", label: "Heat " + n, entries: [{ number: "1" }, { number: "2" }] }, extra || {});

t("a heat whose name lists its dances is multi-dance", () => {
  const d = { heats: [H(5, "American Rhythm Championships (C/R/SW)")] };
  const m = J.multiDanceOf(d, d.heats[0]);
  assert.deepStrictEqual(m.dances, ["Cha Cha", "Rumba", "Swing"]); assert.strictEqual(m.how, "heat");
});
t("a Setup group (d.multis) gives dance position across separate heats", () => {
  const d = { heats: [H(1, "Waltz"), H(2, "Tango"), H(3, "Foxtrot")], multis: [{ id: "m1", name: "Smooth Champ", heats: [1, 2, 3] }] };
  const m = J.multiDanceOf(d, d.heats[1]);
  assert.strictEqual(m.index, 2); assert.strictEqual(m.dances.length, 3); assert.strictEqual(m.how, "group");
});
t("a run of separate-dance semi-final heats is multi-dance, stepping over the other ballroom's heats", () => {
  const d = { heats: [
    H(10, "Mambo"),
    H(11, "Cha Cha", "Semi-final Round", { ballroom: "Ballroom A" }), H(12, "Cha Cha", "", { ballroom: "Ballroom B" }),
    H(13, "Rumba", "Semi-final Round", { ballroom: "Ballroom A" }), H(14, "Rumba", "", { ballroom: "Ballroom B" }),
    H(15, "East Coast Swing", "Semi-final Round"),
    H(16, "Bolero"),
  ] };
  const m = J.multiDanceOf(d, d.heats[3]);
  assert.ok(m); assert.strictEqual(m.index, 2); assert.deepStrictEqual(m.dances, ["Cha Cha", "Rumba", "East Coast Swing"]);
  assert.strictEqual(J.multiDanceOf(d, d.heats[2]), null, "the other ballroom's non-round heat is not a multi round");
});
t("a lone semi-final and plain single-dance heats are not multi-dance", () => {
  const d = { heats: [H(1, "Waltz"), H(2, "Bolero", "Semi-final Round"), H(3, "Tango")] };
  assert.strictEqual(J.multiDanceOf(d, d.heats[1]), null);
  assert.strictEqual(J.multiDanceOf(d, d.heats[0]), null);
});
t("recall spots are never multi-dance", () => {
  const d = { heats: [H(1, "Cha Cha", "Semi-final Round"), H(2, "Rumba", "Semi-final Round", { recall: true })] };
  assert.strictEqual(J.multiDanceOf(d, d.heats[1]), null);
});
console.log(n + " tests passed");
