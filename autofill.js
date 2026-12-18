// Auto-fill the linked next round from recall marks.
// Recall spots (h.recall, h.of = source heat n) come after their source heat: one spot (the Final) after a semi-final,
// two spots (Semi-final, then Final) after a quarter-final. Every spot but the last of its chain is itself a recall round.
const judging = require("./judging");

const spotsOf = (d, srcN) => (d.heats || []).filter((x) => x.recall && x.of === srcN).sort((a, b) => a.n - b.n);

// Mark each recall spot: laterRole "semi" (more rounds follow it) or "final" (last spot of the chain).
function markLaterRoles(d) {
  const groups = new Map();
  for (const h of d.heats || []) if (h.recall) { if (!groups.has(h.of)) groups.set(h.of, []); groups.get(h.of).push(h); }
  for (const arr of groups.values()) {
    arr.sort((a, b) => a.n - b.n);
    arr.forEach((h, i) => { h.laterRole = i === arr.length - 1 ? "final" : "semi"; });
  }
}

// The spot this heat's recalled couples go to, or null (finals, or heats without later rounds).
function nextSpot(d, h) {
  if (!h) return null;
  if (h.recall) {
    const sib = spotsOf(d, h.of), i = sib.findIndex((x) => x.n === h.n);
    return i >= 0 && i < sib.length - 1 ? sib[i + 1] : null;
  }
  if (judging.roundOf(h).type !== "semi") return null;
  return spotsOf(d, h.n)[0] || null;
}


const entryNum = judging.coupleNum;
const catKeyOf = (d, h, e) => (judging.isChampHeat(h) && (String(e.event || "").trim() || String(e.level || "").trim())) ? (String(e.event || "").trim() || String(e.level || "").trim()) : judging.categoryOf(d, h, e);

function targetHasMarks(MARKS, t) {
  for (const rec of Object.values(MARKS || {})) if (rec && rec.n === t.n && Object.values(rec.judges || {}).some((m) => m && m.cats && Object.keys(m.cats).length)) return true;
  return false;
}

// Work out, per event, which couples go through. Returns null when the heat is not ready.
function planFor(d, h) {
  const res = judging.heatResult(d, h, null);
  return res;
}

// Recompute the auto-fill from heat h into its next spot. ctx: { DATA, MARKS, marksOf }.
// Returns true when the next spot's entries changed.
function applyFrom(ctx, h) {
  const d = ctx.DATA, t = nextSpot(d, h);
  if (!t) return false;
  const judges = d.judges || [];
  if (!judges.length) return false;
  const r = judging.heatResult(d, h, ctx.marksOf(h));
  const allIn = r.judges.length > 0 && r.outstanding.length === 0 && r.judges.some((j) => j.submitted);
  const af = t.autoFill && t.autoFill.from === h.n ? t.autoFill : { from: h.n, cats: {} };
  const before = JSON.stringify([t.entries || [], t.autoFill || null]);
  if (targetHasMarks(ctx.MARKS, t)) { // next round already judged: never change its roster
    if (!t.autoFill) return false;
    t.autoFill.locked = true;
    return JSON.stringify([t.entries || [], t.autoFill || null]) !== before;
  }
  if (t.autoFill && t.autoFill.locked) return false;
  // Entries on the spot that auto-fill did not put there (manual additions) are kept and block nothing else.
  const owned = new Set();
  if (t.autoFill) for (const c of Object.values(t.autoFill.cats || {})) for (const n of c.nums || []) owned.add(String(n));
  const prevManual = t.autoFill && Array.isArray(t.autoFill.manualNums) ? new Set(t.autoFill.manualNums.map(String)) : null;
  const manual = (t.entries || []).filter((e) => prevManual ? prevManual.has(entryNum(e)) : !owned.has(entryNum(e)));
  const manualKeys = new Set(manual.map((e) => catKeyOf(d, h, e)));
  const decisions = {};
  for (const c of r.cats) {
    const prev = af.cats[c.key];
    if (manualKeys.has(c.key)) { decisions[c.key] = { status: "manual", nums: [] }; continue; }
    if (!allIn) { decisions[c.key] = prev && prev.status !== "waiting" ? prev : { status: "waiting", nums: [] }; if (!allIn && prev && prev.manualTie) decisions[c.key] = prev; continue; }
    if (!c.contested) { decisions[c.key] = { status: "filled", nums: c.couples.map((x) => String(x.num)), how: "uncontested" }; continue; }
    const rc = c.recall;
    if (!rc) { decisions[c.key] = { status: "waiting", nums: [] }; continue; }
    if (rc.tie) {
      if (prev && prev.manualTie && prev.tieSig === tieSig(rc)) { decisions[c.key] = prev; continue; } // keep the scrutineer's choice
      const tied = rc.rows.filter((x) => x.tieAtCut);
      decisions[c.key] = { status: "tie", nums: [], cutMarks: rc.cutMarks, target: rc.target, tied: tied.map((x) => ({ num: String(x.num), marks: x.marks })), above: rc.rows.filter((x) => x.marks > rc.cutMarks).map((x) => String(x.num)), tieSig: tieSig(rc) };
      continue;
    }
    decisions[c.key] = { status: "filled", nums: rc.rows.filter((x) => x.recalled).map((x) => String(x.num)), how: "auto" };
  }
  af.cats = decisions;
  af.waiting = !allIn;
  af.manualNums = manual.map(entryNum);
  rebuildEntries(d, h, t, af, manual);
  t.autoFill = af;
  return JSON.stringify([t.entries || [], t.autoFill || null]) !== before;
}
const tieSig = (rc) => rc.rows.map((x) => x.num + ":" + x.marks).join(",") + "|" + rc.target;

// Entries of the next spot: source entries (full objects, source order) whose couple goes through, plus manual entries.
function rebuildEntries(d, h, t, af, manual) {
  const keep = new Set(manual.map((e) => entryNum(e)));
  const pass = new Set();
  for (const c of Object.values(af.cats)) if (c.status === "filled") for (const n of c.nums) pass.add(String(n));
  const out = [];
  for (const e of h.entries || []) {
    if (e.scratched === true) continue;
    const n = entryNum(e);
    if (keep.has(n)) continue;
    if (pass.has(n)) { const c = { ...e }; delete c.autoFilled; out.push(c); }
  }
  t.entries = out.concat(manual);
}

// Scrutineer resolves a tie: mode "include" (everyone at or above the cutoff) or "cut" (only strictly above).
function resolveTie(ctx, h, catKey, mode) {
  const d = ctx.DATA, t = nextSpot(d, h);
  if (!t) throw new Error("This heat has no linked next round");
  if (mode !== "include" && mode !== "cut") throw new Error("Choose include or cut");
  if (targetHasMarks(ctx.MARKS, t)) throw new Error("The next round already has judge marks");
  applyFrom(ctx, h);
  const af = t.autoFill, c = af && af.cats[catKey];
  if (!c || c.status !== "tie") throw new Error("No tie at the cutoff for this event");
  const r = judging.heatResult(d, h, ctx.marksOf(h));
  const rc = (r.cats.find((x) => x.key === catKey) || {}).recall;
  if (!rc || !rc.tie) throw new Error("No tie at the cutoff for this event");
  const nums = rc.rows.filter((x) => (mode === "include" ? x.marks >= rc.cutMarks : x.marks > rc.cutMarks)).map((x) => String(x.num));
  af.cats[catKey] = { status: "filled", nums, how: mode, manualTie: true, tieSig: tieSig(rc) };
  const owned = new Set(); for (const x of Object.values(af.cats)) for (const n of x.nums || []) owned.add(String(n));
  // manual = entries not produced by auto-fill before this change: recompute from current entries minus owned ones is unsafe; track manual list
  const mn = new Set((af.manualNums || []).map(String));
  const manual = (t.entries || []).filter((e) => mn.has(entryNum(e)));
  rebuildEntries(d, h, t, af, manual);
  return t;
}

// Status for the staff Results tab.
function statusFor(ctx, h) {
  const d = ctx.DATA, out = { next: null, ties: [], events: [] };
  const t = nextSpot(d, h);
  if (t) {
    const af = t.autoFill && t.autoFill.from === h.n ? t.autoFill : null;
    out.next = { n: t.n, label: t.label || "", role: t.laterRole || "final", couples: (t.entries || []).filter((e) => e.scratched !== true).length, locked: !!(af && af.locked) || targetHasMarks(ctx.MARKS, t) };
    if (af) for (const [key, c] of Object.entries(af.cats || {})) {
      if (c.status === "tie") out.ties.push({ key, cutMarks: c.cutMarks, target: c.target, tied: c.tied, above: c.above });
      out.events.push({ key, status: c.status, how: c.how || null, count: (c.nums || []).length });
    }
  }
  if (h.recall && h.autoFill) out.filledHere = { from: h.autoFill.from, couples: (h.entries || []).length };
  return out;
}

// All unresolved ties, for the top indicator.
function allTies(ctx) {
  const out = [];
  for (const h of ctx.DATA.heats || []) {
    if (judging.roundOf(h).type !== "semi") continue;
    const s = statusFor(ctx, h);
    for (const x of s.ties) out.push({ n: h.n, label: h.label || "", key: x.key });
  }
  return out;
}

// Recompute every recall round (used after judge sync / restore / startup).
function applyAll(ctx) {
  let changed = false;
  for (const h of ctx.DATA.heats || []) if (judging.roundOf(h).type === "semi" && nextSpot(ctx.DATA, h)) { if (applyFrom(ctx, h)) changed = true; }
  return changed;
}

module.exports = { markLaterRoles, nextSpot, applyFrom, resolveTie, statusFor, allTies, applyAll, spotsOf };
