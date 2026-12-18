// Auto-fill of the linked next round from recall marks. Run: node tests/autofill.test.js
const assert = require("assert");
const J = require("../judging");
const R = require("../recalls");
const AF = require("../autofill");
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok", name); };

const judges = [{ id: "j1", name: "A" }, { id: "j2", name: "B" }, { id: "j3", name: "C" }];
const E = (num, event) => ({ studentId: "", proId: "", couple: +num, number: String(num), level: event.replace(/^[LG]-\\S+ /, ""), event, lead: "L" + num, follow: "F" + num });
function comp(later, entries, label) {
  const d = { judges, heats: [
    { n: 1, label, dance: "American Smooth Scholarship (W/T/F/VW)", style: "", day: "Thursday", minute: 100, time: "1:00 PM", entries, later },
    { n: 2, label: "Heat 900", dance: "Waltz", style: "", day: "Thursday", minute: 400, time: "6:00 PM", entries: [E(999, "X")] },
  ] };
  R.insertRecalls(d); AF.markLaterRoles(d);
  return d;
}
const ctxOf = (d) => { const MARKS = {}; return { DATA: d, MARKS, marksOf: (h) => MARKS[J.roundKey(h)] || null }; };
// Submit recalls for every judge: picks[judgeIndex] = { catKey: [nums] } (same on each dance if multi)
function submitAll(ctx, h, picks) {
  const key = J.roundKey(h), dances = J.dancesOf(h);
  const rec = ctx.MARKS[key] = ctx.MARKS[key] || { n: h.n, round: J.roundOf(h), judges: {} };
  picks.forEach((p, i) => {
    const cats = {};
    for (const [k, nums] of Object.entries(p)) cats[k] = dances ? { dances: Object.fromEntries(dances.map((dn) => [dn, { recalls: nums }])) } : { recalls: nums };
    rec.judges[judges[i].id] = { submitted: true, at: Date.now(), cats };
  });
}
const spot = (d, label) => d.heats.find((h) => h.label === label);
const nums = (h) => (h.entries || []).map((e) => e.number);

const EV = "G-S Gentlemen American Smooth Championships (W/T/F/VW)";
const one = (k) => Array.from({ length: k }, (_, i) => E(100 + i, EV));

t("clean semi -> final auto-fill, full entry objects in source order", () => {
  const d = comp(["Thursday 2:00 PM"], one(10), "Heat 637");
  const ctx = ctxOf(d), h = d.heats.find((x) => x.label === "Heat 637"), f = spot(d, "Heat 637 · Recall");
  assert.strictEqual(J.roundOf(h).type, "semi"); assert.strictEqual(J.roundOf(f).type, "final");
  const key = J.judgeCats(d, h)[0].key, tgt = J.roundOf(h).recall;
  const top = one(10).map((e) => e.number).slice(0, tgt);
  submitAll(ctx, h, [{ [key]: top }, { [key]: top }]);
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), [], "not filled until all judges submit");
  submitAll(ctx, h, [{ [key]: top }, { [key]: top }, { [key]: top }]);
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), top);
  assert.deepStrictEqual(f.entries[0], h.entries[0], "full entry copied");
  const st = AF.statusFor(ctx, h);
  assert.strictEqual(st.next.n, f.n); assert.strictEqual(st.next.couples, tgt); assert.strictEqual(st.events[0].status, "filled");
});

t("tie at cutoff is flagged, not filled; include and cut resolutions fill the final", () => {
  for (const mode of ["include", "cut"]) {
    const d = comp(["Thursday 2:00 PM"], one(10), "Heat 637");
    const ctx = ctxOf(d), h = d.heats.find((x) => x.label === "Heat 637"), f = spot(d, "Heat 637 · Recall");
    const key = J.judgeCats(d, h)[0].key, tgt = J.roundOf(h).recall; // 6
    const ids = one(10).map((e) => e.number);
    const sure = ids.slice(0, tgt - 1);
    // last spot tied between ids[tgt-1] and ids[tgt]: each gets one judge
    submitAll(ctx, h, [{ [key]: [...sure, ids[tgt - 1]] }, { [key]: [...sure, ids[tgt]] }, { [key]: [...sure] }]);
    AF.applyFrom(ctx, h);
    const st = AF.statusFor(ctx, h);
    assert.strictEqual(st.ties.length, 1, mode + ": tie flagged");
    assert.deepStrictEqual(st.ties[0].tied.map((x) => x.num).sort(), [ids[tgt - 1], ids[tgt]].sort());
    assert.deepStrictEqual(nums(f), [], "tie: nothing filled");
    assert.strictEqual(AF.allTies(ctx).length, 1);
    AF.resolveTie(ctx, h, key, mode);
    const want = mode === "include" ? ids.slice(0, tgt + 1) : sure;
    assert.deepStrictEqual(nums(f), want, mode);
    assert.strictEqual(AF.allTies(ctx).length, 0);
    // resubmitting the same marks keeps the scrutineer's decision
    AF.applyFrom(ctx, h);
    assert.deepStrictEqual(nums(f), want, mode + ": decision kept");
  }
});

t("multi-event heat: clean event fills, tied event waits", () => {
  const L = "L-S2 Pro/Am Closed Silver American Smooth Scholarship (W/T/F/VW)", G = "G-S2 Pro/Am Closed Silver American Smooth Scholarship (W/T/F/VW)";
  const ents = [...Array.from({ length: 10 }, (_, i) => E(200 + i, L)), ...Array.from({ length: 5 }, (_, i) => E(300 + i, G))];
  const d = comp(["Thursday 2:00 PM"], ents, "Heat 567");
  const ctx = ctxOf(d), h = d.heats.find((x) => x.label === "Heat 567"), f = spot(d, "Heat 567 · Recall");
  const cats = J.judgeCats(d, h); const lc = cats.find((c) => c.key === L), gc = cats.find((c) => c.key === G);
  const lt = lc.recall, gt = Math.min(gc.recall != null ? gc.recall : J.roundOf(h).recall, 5);
  const lid = ents.filter((e) => e.event === L).map((e) => e.number), gid = ents.filter((e) => e.event === G).map((e) => e.number);
  const sure = lid.slice(0, lt - 1), gtop = gid.slice(0, gt);
  submitAll(ctx, h, [
    { [L]: [...sure, lid[lt - 1]], [G]: gtop },
    { [L]: [...sure, lid[lt]], [G]: gtop },
    { [L]: [...sure], [G]: gtop },
  ]);
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), gtop, "only the clean event is filled");
  const st = AF.statusFor(ctx, h);
  assert.deepStrictEqual(st.ties.map((x) => x.key), [L]);
  AF.resolveTie(ctx, h, L, "cut");
  assert.deepStrictEqual(nums(f), [...sure, ...gtop], "source order, both events");
});

t("quarter -> semi -> final chain: the filled semi is a recall round and fills the final", () => {
  const d = comp(["Thursday 2:00 PM", "Thursday 3:00 PM"], one(18), "Heat 245");
  const ctx = ctxOf(d), q = d.heats.find((x) => x.label === "Heat 245");
  const spots = AF.spotsOf(d, q.n);
  assert.strictEqual(spots.length, 2);
  const [s, f] = spots;
  assert.strictEqual(J.roundOf(q).auto, "quarter");
  assert.strictEqual(J.roundOf(s).type, "semi", "semi spot judged as recall round");
  assert.strictEqual(J.roundOf(f).type, "final");
  assert.strictEqual(AF.nextSpot(d, s).n, f.n);
  assert.strictEqual(AF.nextSpot(d, f), null);
  const key = J.judgeCats(d, q)[0].key, qt = J.roundOf(q).recall;
  const ids = one(18).map((e) => e.number), qtop = ids.slice(0, qt);
  submitAll(ctx, q, [{ [key]: qtop }, { [key]: qtop }, { [key]: qtop }]);
  AF.applyFrom(ctx, q);
  assert.deepStrictEqual(nums(s), qtop);
  assert.deepStrictEqual(nums(f), [], "final waits for the semi");
  const skey = J.judgeCats(d, s)[0].key, sr = J.roundOf(s), sc = J.judgeCats(d, s)[0];
  const stgt = Math.min(sc.recall != null ? sc.recall : sr.recall, qtop.length), stop = qtop.slice(0, stgt);
  submitAll(ctx, s, [{ [skey]: stop }, { [skey]: stop }, { [skey]: stop }]);
  AF.applyFrom(ctx, s);
  assert.deepStrictEqual(nums(f), stop);
});

t("a next round with judge marks is not overwritten; unlock recomputes only before that", () => {
  const d = comp(["Thursday 2:00 PM"], one(10), "Heat 637");
  const ctx = ctxOf(d), h = d.heats.find((x) => x.label === "Heat 637"), f = spot(d, "Heat 637 · Recall");
  const key = J.judgeCats(d, h)[0].key, tgt = J.roundOf(h).recall, ids = one(10).map((e) => e.number);
  const top = ids.slice(0, tgt);
  submitAll(ctx, h, [{ [key]: top }, { [key]: top }, { [key]: top }]);
  AF.applyFrom(ctx, h);
  // judge changes: unlock one judge -> not all in -> roster kept
  const rec = ctx.MARKS[J.roundKey(h)]; rec.judges.j3.submitted = false;
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), top);
  const top2 = ids.slice(1, tgt + 1);
  submitAll(ctx, h, [{ [key]: top2 }, { [key]: top2 }, { [key]: top2 }]);
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), top2, "recomputed after resubmit");
  // final gets marks -> locked
  ctx.MARKS[J.roundKey(f)] = { n: f.n, judges: { j1: { submitted: true, cats: { [key]: { places: top2 } } } } };
  submitAll(ctx, h, [{ [key]: top }, { [key]: top }, { [key]: top }]);
  AF.applyFrom(ctx, h);
  assert.deepStrictEqual(nums(f), top2, "next round with marks unchanged");
});

console.log(n + " tests passed");
