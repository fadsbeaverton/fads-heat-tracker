// Run: node tests/dayof.test.js   (day-of scratches and add-ins; pure, uses an inline fixture)
const assert = require("assert");
const store = require("../comp-store");
const { buildStudioHeats } = require("../studio");
const judging = require("../judging");
const C = require("../conflicts");
const t = (name, fn) => { fn(); console.log("ok", name); };
const mk = () => ({
  comp: { name: "T", date: "Friday, December 4, 2026" },
  pros: [{ id: "p1", name: "Alex Aillon" }, { id: "p2", name: "Kacey Bicking" }, { id: "p3", name: "Megan Whetstone" }],
  students: [{ id: "s1", name: "Maile Crowder", proId: "p1", code: "AAAAAA" }, { id: "s2", name: "Julie Ackelson", proId: "p2", code: "BBBBBB" }, { id: "s3", name: "Jessi Aillon", proId: "p3", code: "CCCCCC" }, { id: "s4", name: "Kyle Woock", proId: "p3", code: "DDDDDD" }],
  heats: [
    { n: 1, dance: "Waltz", style: "Closed", minute: 1170, time: "7:30 PM", entries: [{ studentId: "s1", proId: "p1", couple: 101, lead: "Alex Aillon", follow: "Maile Crowder" }, { studentId: "s2", proId: "p2", couple: 102, lead: "Kacey Bicking", follow: "Julie Ackelson" }] },
    { n: 2, dance: "Tango", style: "Closed", minute: 1172, time: "7:32 PM", entries: [{ studentId: "s3", proId: "p3", couple: 103, lead: "Kyle Woock", follow: "Megan Whetstone" }] },
  ],
  breaks: [], schedule: [], events: [], awards: [], heatMinutes: 2,
});
const act = (d, b) => store.apply(d, b);
const ekOf = (d, n, i) => store.entryKey(d.heats[n - 1].entries[i]);

t("scratch flags the entry and keeps it in the heat", () => {
  const d = mk(); act(d, { action: "scratch-entry", heat: 1, ek: ekOf(d, 1, 0) });
  assert.strictEqual(d.heats[0].entries.length, 2); assert.strictEqual(d.heats[0].entries[0].scratched, true); assert.ok(!d.heats[0].entries[1].scratched);
});
t("scratching twice, or a couple not in the heat, is an error", () => {
  const d = mk(); const k = ekOf(d, 1, 0); act(d, { action: "scratch-entry", heat: 1, ek: k });
  assert.throws(() => act(d, { action: "scratch-entry", heat: 1, ek: k }), /already scratched/);
  assert.throws(() => act(d, { action: "scratch-entry", heat: 2, ek: k }), /not in heat 2/);
  assert.throws(() => act(d, { action: "scratch-entry", heat: 99, ek: k }), /Heat not found/);
});
t("undo scratch clears the flag", () => {
  const d = mk(); const k = ekOf(d, 1, 0); act(d, { action: "scratch-entry", heat: 1, ek: k }); act(d, { action: "unscratch-entry", heat: 1, ek: k });
  assert.ok(!("scratched" in d.heats[0].entries[0]));
  assert.throws(() => act(d, { action: "unscratch-entry", heat: 1, ek: k }), /not scratched/);
});
t("add-couple: pro lead + student follow", () => {
  const d = mk(); act(d, { action: "add-couple", heat: 2, leadId: "p2", followId: "s4" });
  const e = d.heats[1].entries[1]; assert.deepStrictEqual([e.studentId, e.proId, e.lead, e.follow, e.added], ["s4", "p2", "Kacey Bicking", "Kyle Woock", true]);
});
t("add-couple: student lead + pro follow", () => {
  const d = mk(); act(d, { action: "add-couple", heat: 2, leadId: "s4", followId: "p1" });
  const e = d.heats[1].entries[1]; assert.deepStrictEqual([e.studentId, e.proId, e.lead, e.follow], ["s4", "p1", "Kyle Woock", "Alex Aillon"]);
});
t("add-couple: two students gets a partner record for the lead, so the lead sees the heat", () => {
  const d = mk(); act(d, { action: "add-couple", heat: 2, leadId: "s4", followId: "s2" });
  const e = d.heats[1].entries[1]; assert.strictEqual(e.studentId, "s2");
  const pro = d.pros.find((p) => p.id === e.proId); assert.strictEqual(pro.name, "Kyle Woock");
});
t("add-couple: two pros with no student record is refused; same dancer twice is refused; duplicate couple is refused", () => {
  const d = mk();
  assert.throws(() => act(d, { action: "add-couple", heat: 2, leadId: "p1", followId: "p2" }), /must be a student/);
  assert.throws(() => act(d, { action: "add-couple", heat: 2, leadId: "p1", followId: "p1" }), /two different/);
  assert.throws(() => act(d, { action: "add-couple", heat: 1, lead: "Alex Aillon", follow: "Maile Crowder" }), /already in heat/);
  assert.throws(() => act(d, { action: "add-couple", heat: 9, leadId: "p1", followId: "s1" }), /Heat not found/);
  assert.throws(() => act(d, { action: "add-couple", heat: 1, leadId: "nope", followId: "s1" }), /Choose a dancer/);
});
t("an added couple gets a unique couple number inside its heat", () => {
  const d = mk(); act(d, { action: "add-couple", heat: 2, leadId: "p1", followId: "s3" }); // Jessi already dances heat 2 (a conflict, but allowed)
  const nums = d.heats[1].entries.map((e) => e.couple); assert.strictEqual(new Set(nums).size, nums.length);
});
t("conflict check sees an add-in and ignores a scratch", () => {
  const d = mk(); act(d, { action: "add-couple", heat: 1, leadId: "p1", followId: "s3" }); // Alex now twice in heat 1
  const hard = (x) => C.findConflicts(x, { minGapMin: 0 }).counts.hard;
  assert.ok(hard(d) >= 1, "add-in should conflict");
  act(d, { action: "scratch-entry", heat: 1, ek: store.entryKey(d.heats[0].entries[2]) });
  assert.strictEqual(hard(d), 0);
});
t("judging ignores scratched couples", () => {
  const d = mk(); const before = judging.categories(d, d.heats[0])[0].couples.length;
  act(d, { action: "scratch-entry", heat: 1, ek: ekOf(d, 1, 0) });
  assert.strictEqual(judging.categories(d, d.heats[0])[0].couples.length, before - 1);
});
t("studio payload marks scratched couples", () => {
  const d = mk(); act(d, { action: "scratch-entry", heat: 1, ek: ekOf(d, 1, 0) });
  const by = new Map(d.students.map((s) => [s.id, { id: s.id, name: s.name, studio: "X" }]));
  const h = buildStudioHeats(d, by).heats.find((x) => x.n === 1);
  assert.deepStrictEqual(h.couples.map((c) => !!c.scratched), [true, false]);
});
t("dayOfEdits lists add-ins and scratches; restore-dayof rebuilds them on fresh data, twice safely", () => {
  const d = mk();
  act(d, { action: "scratch-entry", heat: 1, ek: ekOf(d, 1, 1) });
  act(d, { action: "add-couple", heat: 2, leadId: "p2", followId: "s4" });
  act(d, { action: "scratch-entry", heat: 2, ek: store.entryKey(d.heats[1].entries[1]) });
  const ed = store.dayOfEdits(d);
  assert.strictEqual(ed.scratches.length, 1); assert.strictEqual(ed.adds.length, 1); assert.strictEqual(ed.adds[0].scratched, true);
  const fresh = mk(); const r = act(fresh, { action: "restore-dayof", edits: ed }).restored;
  assert.deepStrictEqual([r.adds, r.scratches, r.skipped], [1, 1, 0]);
  assert.deepStrictEqual(store.dayOfEdits(fresh), ed);
  const r2 = act(fresh, { action: "restore-dayof", edits: ed }).restored;
  assert.deepStrictEqual([r2.adds, r2.scratches], [0, 0]);
  assert.strictEqual(fresh.heats[1].entries.length, 2);
});
t("restore-dayof skips junk", () => {
  const d = mk(); const r = act(d, { action: "restore-dayof", edits: { adds: [{ n: 99, lead: "x", follow: "y" }, { n: 1, lead: "Nobody", follow: "Else" }], scratches: [{ n: 1, ek: "zzz" }] } }).restored;
  assert.deepStrictEqual([r.adds, r.scratches, r.skipped], [0, 0, 2]);
});
console.log("ALL DAY-OF TESTS PASSED");
