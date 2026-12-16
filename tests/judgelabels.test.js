// Program heat labels on the judge page and admin Results, and the judge page holding an unsubmitted sheet.
// Run: node tests/judgelabels.test.js
const assert = require("assert");
const fs = require("fs"), path = require("path");
const J = require("../judging");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };
const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

t("results carry the program heat label", () => {
  const h = { n: 241, label: "Heat 191", dance: "Cha Cha", style: "", entries: [{ number: "1" }, { number: "2" }] };
  assert.strictEqual(J.heatResult({ heats: [h], judges: [] }, h, null).heatLabel, "Heat 191");
});
t("judge page shows program labels and keeps internal n for navigation", () => {
  const s = rd("public/judge.html");
  assert.ok(s.includes('$("#hnum").textContent = progLabel(H.heatLabel, H.n);'));
  assert.ok(s.includes("Floor: ${esc(floorLabel"));
  assert.ok(!/"Heat " \+ H\.n/.test(s));
  assert.ok(s.includes("loadHeat(H.n - 1)") && s.includes("{ code, n: H.n,"));
  assert.ok(!/<input[^>]*jump/i.test(s), "no jump box added");
});
t("judge page holds an unsubmitted sheet and catches up after submit", () => {
  const s = rd("public/judge.html");
  assert.ok(s.includes("if (!holdsSheet()) loadHeat(floor); else render();"));
  assert.ok(!/busyHere/.test(s), "old mid-marking-only rule replaced");
  assert.ok(s.includes("if (follow && H.n !== floor) { await loadHeat(floor); return; }"));
});
t("admin Results shows program labels", () => {
  const s = rd("public/simple-control.html");
  assert.ok(s.includes('$("#rHeat").textContent = progLabel(r.heatLabel, r.n);'));
  assert.ok(s.includes("Problems · ${esc(progLabel(r.heatLabel, r.n))}"));
  assert.ok(s.includes("esc(progLabel(a.heatLabel, a.n))"));
  assert.ok(!/"Heat " \+ r\.n/.test(s));
});
t("server sends the program label to the judge, Results and the CSV", () => {
  const s = rd("server.js");
  assert.ok(s.includes("heatLabel: h.label || \"\""));
  assert.ok(s.includes('["type", "heat", "heat_label", "dance"'));
});
console.log(n + " tests passed");
