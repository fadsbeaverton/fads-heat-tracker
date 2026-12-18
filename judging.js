// Judging: categories within a heat, the skating system (rules 5–8, single dance) and recall tallies.
// Pure functions over comp data + marks so they can be tested on their own.

const Dances = require("./public/dances.js");
const Checks = require("./public/judge-checks.js");
// A championship / scholarship is one heat whose name lists its dances, e.g. "Smooth Championship (W, T, F)". Everyone in a category dances all of them.
function dancesOf(h) { const p = Dances.parse(h.dance) || Dances.parse(h.name || h.title || ""); return p ? p.dances.map((d) => d.name) : null; }
const danceLabel = (h) => Dances.label(h.dance);

const isOpen = (s) => /\bopen\b/i.test(String(s || ""));
const isClosed = (s) => /\bclosed\b/i.test(String(s || ""));

// A couple's category in a heat: Closed/Open (entry level beats heat style), plus level, age and division when present.
function categoryOf(d, h, e) {
  const st = (d.students || []).find((x) => x.id === e.studentId) || {};
  const parts = [];
  const lvlRaw = String(e.level || "").trim();
  let co = "";
  if (isOpen(lvlRaw)) co = "Open"; else if (isClosed(lvlRaw)) co = "Closed";
  else if (isOpen(h.style) && isClosed(h.style)) co = "Closed"; // a mixed "Closed/Open" heat: entries without "Open" are Closed
  else if (isOpen(h.style)) co = "Open"; else if (isClosed(h.style)) co = "Closed";
  else co = String(h.style || "").trim();
  if (co) parts.push(co);
  const lvl = (lvlRaw && !isOpen(lvlRaw) && !isClosed(lvlRaw)) ? lvlRaw : String(st.level || h.level || "").trim();
  if (lvl) parts.push(lvl);
  const age = String(e.age || h.age || "").trim(); if (age) parts.push(age);
  const div = String(e.division || "").trim(); if (div) parts.push(div);
  return parts.join(" · ") || "All couples";
}
const coupleNum = (e) => String(e.number != null && String(e.number).trim() !== "" ? e.number : e.couple != null ? e.couple : "?").trim();

// Championship / scholarship heats can hold several events together (a "+1" heat). Each entry's event is the full CompMngr event,
// including its age/gender code prefix (e.event, e.g. "L-S1 Pro/Am Closed Silver ..."); entry level drops the prefix, so it is only the fallback.
// Such a heat is judged per event: one section per event, placements and recalls within each event.
const isChampHeat = (h) => /champ|scholar/i.test([h.dance, h.style].join(" "));
const eventOf = (e) => String(e.event || "").trim() || String(e.level || "").trim();
// Old category key -> the one event in it (only when every entry of that old key is from the same event), for marks saved before the split.
// Marks saved before events were split: old category key -> the new event key, only when that old key now belongs to exactly one event.
// Old keys: the category name ("Closed"), the entry level (event without its prefix), or the full event itself.
function legacyEventKeys(d, h) {
  const map = new Map();
  if (!isChampHeat(h)) return map;
  const now = new Set(categories(d, h).map((c) => c.key));
  const targets = new Map();
  const add = (k, ev) => { if (!k) return; if (!targets.has(k)) targets.set(k, new Set()); targets.get(k).add(ev); };
  for (const e of h.entries || []) {
    if (e.scratched === true) continue;
    const ev = eventOf(e); if (!ev) continue;
    add(categoryOf(d, h, e), ev);
    add(String(e.level || "").trim(), ev);
  }
  for (const [k, set] of targets) if (set.size === 1) { const ev = [...set][0]; if (ev !== k && !now.has(k)) map.set(k, ev); }
  return map;
}
// Categories in a heat, in order of first appearance: [{ key, couples: [{ num, lead, follow }] }]
function categories(d, h) {
  const pro = new Map((d.pros || []).map((p) => [p.id, p.name]));
  const stu = new Map((d.students || []).map((s) => [s.id, s]));
  const out = [], byKey = new Map();
  for (const e of h.entries || []) {
    if (e.scratched === true) continue; // scratched couples are not judged
    const key = (isChampHeat(h) && eventOf(e)) ? eventOf(e) : categoryOf(d, h, e); // champ/scholarship: one category per event
    let c = byKey.get(key);
    if (!c) { c = { key, couples: [] }; byKey.set(key, c); out.push(c); }
    const s = stu.get(e.studentId) || {};
    c.couples.push({ num: coupleNum(e), lead: e.lead || pro.get(e.proId || s.proId) || "", follow: e.follow || s.name || "" });
  }
  for (const c of out) c.couples.sort((a, b) => (parseFloat(a.num) || 0) - (parseFloat(b.num) || 0) || String(a.num).localeCompare(String(b.num)));
  return out;
}
// Proficiency scores (NDCA 90–99). Which heats get them:
// - Setup can force a heat on (h.scores = "on": every couple gets a required score) or off (h.scores = "off").
// - Otherwise ("Auto"): solos and formations (heat label "Solo …" or the dance says Solo / Formation) and events named "Proficiency"
//   need a score from every judge for every couple; in other single-dance heats a couple alone in its category may get an
//   optional score (their 1st is automatic). Multi-dance heats (championships, scholarships) get none in Auto.
const isSolo = (h) => /^solo\b/i.test(String(h.label || "")) || /\b(solo|formation)\b/i.test(String(h.dance || ""));
const isProficiencyName = (h) => /\bproficien/i.test([h.dance, h.style, h.level, h.name, h.title].filter(Boolean).join(" "));
function scoreModeOf(h) {
  if (h.scores === "on") return "all";
  if (h.scores === "off") return "none";
  if (isSolo(h) || isProficiencyName(h)) return "all";
  if (dancesOf(h)) return "none";
  return "single";
}
// A category's score rule: "required", "optional" or null.
function catScores(h, c) { const m = scoreModeOf(h); return m === "all" ? "required" : (m === "single" && c.couples.length === 1) ? "optional" : null; }
// Categories as judges see them: categories() plus each one's score rule.
const judgeCats = (d, h) => {
  const cats = categories(d, h).map((c) => ({ ...c, scores: catScores(h, c) }));
  const round = roundOf(h);
  // Recall rounds of a combined champ/scholarship heat: each event gets its own recall count, from its own couple count.
  if (round.type === "semi" && isChampHeat(h) && cats.length > 1) for (const c of cats) {
    const n = c.couples.length;
    c.recall = h.round && h.round.type === "semi" ? Math.max(1, Math.min(round.recall, n)) : Math.min(n, defaultRecallN(n, round.auto || "semi"));
  }
  return cats;
};
const catRecall = (round, c) => (c && c.recall != null ? c.recall : round.recall);
const scratchedNums = (h) => (h.entries || []).filter((e) => e.scratched === true).map(coupleNum);
// Each judge's score per couple, the average and its band label.
function scoreRows(c, byJ, submitted) {
  return c.couples.map((x) => {
    const by = {};
    for (const j of submitted) { const v = (((byJ[j.id].cats || {})[c.key] || {}).scores || {})[x.num]; if (Checks.isScore(v)) by[j.id] = Number(v); }
    const a = Checks.average(Object.values(by));
    return { num: x.num, lead: x.lead, follow: x.follow, byJudge: by, avg: a ? a.avg : null, band: a ? a.band : "", n: a ? a.n : 0 };
  });
}

// Which multi-dance event a heat belongs to, for the judge page's number grid (multi-dance recall rounds only).
// 1) one heat whose name lists its dances, e.g. "Smooth Championship (W, T, F)": dances are tabs inside the heat;
// 2) a heat grouped in Setup (d.multis = [{ name, heats }]): each dance is its own heat;
// 3) otherwise a run of 2+ neighbouring heats (within 3 numbers) that are separate dances of one family and are either
//    named Championship / Scholarship, or are recall rounds ("Semi-final Round", "Quarter-final Round" in the style).
//    Recall spots inserted between the dances are skipped. Returns { name, dances: [names], index } or null.
const isRecallStyle = (h) => /\b(semi[- ]?final|quarter[- ]?final)\b/i.test(String(h.style || ""));
function multiDanceOf(d, h) {
  const ds = dancesOf(h);
  if (ds) return { name: String(h.label || "").split(" · ")[0] || h.dance, dances: ds, index: null, how: "heat" };
  const g = (d.multis || []).find((m) => (m.heats || []).includes(h.n));
  const hm = heatMap(d);
  if (g) { const hs = (g.heats || []).filter((n) => hm.has(n)); return { name: g.name, dances: hs.map((n) => hm.get(n).dance), index: hs.indexOf(h.n) + 1, how: "group" }; }
  if (h.recall || !familyOf(h.dance)) return null;
  const H = (d.heats || []).filter((x) => !x.recall).slice().sort((a, b) => a.n - b.n);
  const i = H.findIndex((x) => x.n === h.n); if (i < 0) return null;
  const fam = familyOf(h.dance), day = h.day || "";
  const fits = (x) => !dancesOf(x) && familyOf(x.dance) === fam && (x.day || "") === day && (/champ|scholar/i.test([x.dance, x.style].join(" ")) || isRecallStyle(x));
  if (!fits(h)) return null;
  let a = i, b = i;
  // step over heats that don't fit (e.g. the other ballroom's heats, listed between split-floor heats) if the next fit is close
  const prevFit = (k) => { for (let q = k - 1; q >= 0 && H[q].n >= H[k].n - 3; q--) if (fits(H[q])) return q; return -1; };
  const nextFit = (k) => { for (let q = k + 1; q < H.length && H[q].n <= H[k].n + 3; q++) if (fits(H[q])) return q; return -1; };
  for (let q = prevFit(a); q >= 0; q = prevFit(a)) a = q;
  for (let q = nextFit(b); q >= 0; q = nextFit(b)) b = q;
  const run = H.slice(a, b + 1);
  const distinct = (xs) => { const o = []; for (const x of xs) if (!o.includes(x.dance)) o.push(x.dance); return o; };
  if (run.length < 2 || new Set(run.map((x) => x.dance)).size < 2) return null;
  return { name: [fam, run.some((x) => /scholar/i.test(x.dance)) ? "Scholarship" : run.some((x) => /champ/i.test(x.dance)) ? "Championship" : ""].filter(Boolean).join(" "), dances: distinct(run), index: distinct(run).indexOf(h.dance) + 1, how: "run" };
}

// Recall rounds. A heat is a recall round when Setup says so (h.round), or, with no Setup choice, automatically when its
// Comp Manager style or label says "Semi-final Round" / "Quarter-final Round". A Setup choice (h.round, or h.roundFinal for Final) wins.
// Later rounds scheduled in Comp Manager (later_rounds), kept as h.laterRounds once the recall spots are inserted (h.later before).
const laterOf = (h) => { const l = Array.isArray(h.laterRounds) ? h.laterRounds : Array.isArray(h.later) ? h.later : []; return l.filter((x) => String(x || "").trim()); };
// Style/label "Quarter-final Round" -> quarter; "Semi-final Round" -> semi. Otherwise a heat with later rounds scheduled is a recall round:
// two or more later rounds (semi and final still to come) -> quarter-final; one later round (the final) -> semi-final.
const autoStage = (h) => {
  const t = [h.style, h.label].filter(Boolean).join(" ");
  if (/quarter[- ]?final/i.test(t)) return "quarter";
  if (/semi[- ]?final\s+round/i.test(t)) return "semi";
  const k = laterOf(h).length;
  return k >= 2 ? "quarter" : k === 1 ? "semi" : "";
};
const activeCount = (h) => (h.entries || []).filter((e) => e.scratched !== true).length;
// Default couples to recall (NDCA: at least 50% each round, finals at most 8, a semi typically recalls 6).
// Semi-final: 6, raised to half the couples if that is more, never more than 8 (the final's limit) and never more than the couples there.
// Quarter-final: enough to fill a semi-final of up to 12 (two heats of 6), raised to half the couples if that is more.
function defaultRecall(h, stage) { return defaultRecallN(activeCount(h), stage); }
function defaultRecallN(n, stage) {
  const half = Math.ceil(n / 2);
  let r = stage === "quarter" ? Math.max(12, half) : Math.min(8, Math.max(6, half));
  if (n > 0) r = Math.min(r, n);
  return Math.max(1, r);
}
const roundOf = (h) => {
  if (h.round && h.round.type === "semi") return { type: "semi", recall: Math.max(1, parseInt(h.round.recall, 10) || 1) };
  if (h.roundFinal) return { type: "final" };
  // Recall spots: the last spot of a chain is the Final; an earlier spot (the Semi-final after a quarter-final) is a recall round.
  if (h.recall) return h.laterRole === "semi" ? { type: "semi", recall: defaultRecall(h, "semi"), auto: "semi" } : { type: "final" };
  const st = autoStage(h);
  if (st) return { type: "semi", recall: defaultRecall(h, st), auto: st };
  return { type: "final" };
};
const roundKey = (h) => { const ds = dancesOf(h); return h.n + ":" + roundOf(h).type + (ds ? ":" + ds.join("+") : ""); };

// Skating system, single dance (rules 5–8).
// marks: { judgeId: [num1st, num2nd, ...] } (each judge ranks every couple). Returns [{ num, place, detail }] sorted by place.
function skate(nums, marks) {
  const judges = Object.keys(marks);
  const J = judges.length, n = nums.length;
  if (!J || !n) return [];
  const maj = Math.floor(J / 2) + 1;
  const pl = new Map(nums.map((c) => [c, judges.map((j) => { const i = marks[j].indexOf(c); return i < 0 ? n : i + 1; })]));
  const cnt = (c, k) => pl.get(c).filter((p) => p <= k).length;
  const sum = (c, k) => pl.get(c).filter((p) => p <= k).reduce((a, b) => a + b, 0);
  const res = new Map(), detail = new Map();
  let place = 1;
  const unplaced = new Set(nums);
  function award(group, how) { const avg = place + (group.length - 1) / 2; for (const c of group) { res.set(c, avg); detail.set(c, how); unplaced.delete(c); } place += group.length; }
  // Rank a group that all hold a majority at column k (rules 6 & 7; ties go to the next column, then share the place).
  function resolve(group, k) {
    group = group.slice();
    while (group.length) {
      const maxC = Math.max(...group.map((c) => cnt(c, k)));
      const top = group.filter((c) => cnt(c, k) === maxC);
      let pick = top;
      if (top.length > 1) { const minS = Math.min(...top.map((c) => sum(c, k))); pick = top.filter((c) => sum(c, k) === minS); }
      if (pick.length === 1) award(pick, `${cnt(pick[0], k)} of ${J} at 1–${k}` + (top.length > 1 ? `, sum ${sum(pick[0], k)}` : ""));
      else if (k >= n) award(pick, "tie (shared)");
      else resolve(pick, k + 1); // rule 7: next place column for the tied couples only
      group = group.filter((c) => unplaced.has(c));
    }
  }
  while (unplaced.size) {
    let k = place, cands = [];
    for (; k <= n; k++) { cands = [...unplaced].filter((c) => cnt(c, k) >= maj); if (cands.length) break; }
    if (!cands.length) { award([...unplaced], "no majority"); break; }
    resolve(cands, k);
  }
  return nums.map((c) => ({ num: c, place: res.get(c), detail: detail.get(c), marks: pl.get(c) })).sort((a, b) => a.place - b.place || String(a.num).localeCompare(String(b.num)));
}

// Recalls: total marks, top N, flag a tie at the cutoff. recalls: { judgeId: [nums] }
function tallyRecalls(nums, recalls, target) {
  const tot = new Map(nums.map((c) => [c, 0]));
  for (const j of Object.keys(recalls)) for (const c of recalls[j] || []) if (tot.has(c)) tot.set(c, tot.get(c) + 1);
  const rows = nums.map((c) => ({ num: c, marks: tot.get(c) })).sort((a, b) => b.marks - a.marks || (parseFloat(a.num) || 0) - (parseFloat(b.num) || 0));
  const N = Math.min(target, rows.length);
  const cut = N > 0 ? rows[N - 1].marks : Infinity;
  const tie = N > 0 && N < rows.length && rows[N].marks === cut;
  rows.forEach((r, i) => { r.recalled = r.marks > cut || (r.marks === cut && !tie && i < N); r.tieAtCut = tie && r.marks === cut; });
  return { rows, target: N, tie, cutMarks: cut };
}

// Rank rows that carry counts[i] = number of (i+1)th-place marks: most 1sts, then most 2nds, … Identical counts share a place and are flagged.
function rankByVotes(rows) {
  const P = Math.max(1, ...rows.map((r) => r.counts.length));
  rows.forEach((r) => { r.counts = Array.from({ length: P }, (_, i) => r.counts[i] || 0); r.votes = r.counts.reduce((a, b) => a + b, 0); });
  const cmp = (a, b) => { for (let i = 0; i < P; i++) if (a.counts[i] !== b.counts[i]) return b.counts[i] - a.counts[i]; return 0; };
  rows.sort((a, b) => cmp(a, b) || (parseFloat(a.num) || 0) - (parseFloat(b.num) || 0));
  const anyVotes = rows.some((r) => r.votes);
  rows.forEach((r, i) => { r.place = !anyVotes ? null : i > 0 && cmp(rows[i - 1], r) === 0 ? rows[i - 1].place : i + 1; });
  rows.forEach((r) => { r.tie = anyVotes && rows.some((o) => o !== r && o.place === r.place); });
  return { places: P, rows, ties: rows.some((r) => r.tie), anyVotes };
}

// Full result for one heat: categories, each judge's marks, outstanding judges, and the computed placements / recalls.
// Multi-dance heats: per-dance placements (skating system) or recalls, plus an overall per category
// (finals: most 1st-place marks across all dances, then 2nds…; semis: recall marks summed across dances).
function heatResult(d, h, rec) {
  const round = roundOf(h), judges = d.judges || [], dances = dancesOf(h);
  const cats = judgeCats(d, h);
  const byJ = (rec && rec.judges) || {};
  const contested = cats.filter((c) => c.couples.length >= 2);
  const submitted = judges.filter((j) => byJ[j.id] && byJ[j.id].submitted);
  const needsMarks = contested.length > 0 || cats.some((c) => c.scores === "required");
  const outstanding = needsMarks ? judges.filter((j) => !(byJ[j.id] && byJ[j.id].submitted)) : [];
  const pick = (m) => (m ? (round.type === "semi" ? (m.recalls || []) : (m.places || [])) : null);
  const catsOut = cats.map((c) => {
    const nums = c.couples.map((x) => x.num);
    const base = { key: c.key, couples: c.couples, contested: nums.length >= 2, scoreRule: c.scores || null };
    if (c.scores) base.scores = scoreRows(c, byJ, submitted);
    if (nums.length < 2) return { ...base, result: nums.map((num) => ({ num, place: 1, detail: "uncontested" })) };
    if (dances) {
      const per = dances.map((dance) => {
        const marks = {};
        for (const j of submitted) { const v = pick((((byJ[j.id].cats || {})[c.key] || {}).dances || {})[dance]); if (v) marks[j.id] = v; }
        return round.type === "semi" ? { dance, marks, recall: tallyRecalls(nums, marks, catRecall(round, c)) } : { dance, marks, result: skate(nums, marks) };
      });
      if (round.type === "semi") { // total recall marks across all dances
        const all = {}; per.forEach((p, i) => { for (const [jid, v] of Object.entries(p.marks)) all[jid + "|" + i] = v; });
        return { ...base, multi: true, dances: per, recall: tallyRecalls(nums, all, catRecall(round, c)) };
      }
      const counts = new Map(nums.map((n) => [n, []]));
      for (const p of per) for (const places of Object.values(p.marks)) places.forEach((num, i) => { const r = counts.get(num); if (r) r[i] = (r[i] || 0) + 1; });
      const ov = rankByVotes(c.couples.map((x) => ({ num: x.num, lead: x.lead, follow: x.follow, counts: counts.get(x.num) })));
      return { ...base, multi: true, dances: per, overall: ov };
    }
    const marks = {};
    for (const j of submitted) { const v = pick((byJ[j.id].cats || {})[c.key]); if (v) marks[j.id] = v; }
    if (round.type === "semi") return { ...base, marks, recall: tallyRecalls(nums, marks, catRecall(round, c)) };
    return { ...base, marks, result: skate(nums, marks) };
  });
  const r = { n: h.n, heatLabel: h.label || "", dance: h.dance, label: danceLabel(h), dances, style: h.style, time: h.time, round, key: roundKey(h), judges: judges.map((j) => ({ id: j.id, name: j.name, submitted: !!(byJ[j.id] && byJ[j.id].submitted), at: byJ[j.id] && byJ[j.id].at })), outstanding: outstanding.map((j) => j.name), contested: contested.length > 0, needsMarks, scoreMode: scoreModeOf(h), scored: cats.some((c) => c.scores), cats: catsOut };
  r.problems = heatProblems(d, h, rec, r);
  return r;
}

// Problems for the Chairman of Adjudicators (NDCA: discrepancies in judges' marks go to the Chairman, not the scrutineer).
// Returns [{ type, text }]. "waiting" (judges still outstanding) is listed only once at least one judge has submitted.
function heatProblems(d, h, rec, r) {
  const out = [], judges = d.judges || [], byJ = (rec && rec.judges) || {};
  const jn = new Map(judges.map((j, i) => [j.id, "J" + (i + 1) + " " + j.name]));
  const round = roundOf(h), cats = judgeCats(d, h), sheet = { round, dances: dancesOf(h), cats };
  const scratched = scratchedNums(h);
  for (const j of judges) {
    const m = byJ[j.id]; if (!m || !m.submitted) continue;
    for (const p of Checks.sheetProblems(sheet, m.cats, { final: true, scratched })) out.push({ type: p.type, judge: j.id, text: jn.get(j.id) + " · " + p.text });
  }
  const anyMarks = judges.some((j) => byJ[j.id] && byJ[j.id].submitted);
  for (const c of cats) {
    const n = c.couples.length; if (n < 2) continue;
    if (round.type === "semi" && catRecall(round, c) < Math.ceil(n / 2)) out.push({ type: "recall-under-half", text: c.key + ": recalling " + catRecall(round, c) + " of " + n + " couples is under half. NDCA recalls at least 50% (" + Math.ceil(n / 2) + ")." });
    if (round.type !== "semi" && n > 8 && anyMarks) out.push({ type: "final-over-8", text: c.key + ": final has " + n + " couples. NDCA finals have at most 8; consider a semifinal." });
  }
  for (const c of (r && r.cats) || []) {
    if (c.recall && c.recall.tie && anyMarks) { const t = c.recall.rows.filter((x) => x.tieAtCut).map((x) => x.num); out.push({ type: "tie-at-cutoff", text: c.key + ": tie at the recall cutoff, #" + t.join(", #") + " (" + c.recall.cutMarks + " marks each) for " + (c.recall.target - c.recall.rows.filter((x) => x.recalled).length) + " spot" + (c.recall.target - c.recall.rows.filter((x) => x.recalled).length === 1 ? "" : "s") + "." }); }
    if (!c.contested && c.couples.length === 1 && !(c.result && c.result[0] && c.result[0].place === 1)) out.push({ type: "single-no-first", text: c.key + ": #" + c.couples[0].num + " is the only couple but has no 1st. NDCA: a lone couple must get 1st." });
  }
  if (r && r.outstanding.length && anyMarks) out.push({ type: "waiting", text: "Waiting on " + r.outstanding.length + " of " + judges.length + " judges: " + r.outstanding.join(", ") + "." });
  return out;
}

// ---- Multi-dance events (championships, scholarships) ----
// Stored in comp data as d.multis = [{ id, name, heats: [n, ...] }], one heat per dance.
// Overall winner: most 1st-place marks from all judges across all the event's dances, then most 2nds, 3rds, and so on.
const FAMILY = [
  ["Smooth", /^(waltz|tango|foxtrot|fox ?trot|viennese waltz|v\.? ?waltz|peabody)$/i],
  ["Rhythm", /^(cha ?cha|rumba|east coast swing|swing|bolero|mambo|merengue|hustle|west coast swing|wcs)$/i],
  ["Standard", /^(quickstep|slow foxtrot|international waltz|international tango)$/i],
  ["Latin", /^(samba|jive|paso ?doble|paso)$/i],
];
const KNOWN_DANCES = /\b(viennese waltz|v\.? ?waltz|waltz|tango|foxtrot|fox ?trot|peabody|quickstep|cha ?cha|rumba|east coast swing|west coast swing|swing|bolero|mambo|merengue|hustle|samba|jive|paso ?doble|paso|salsa|lindy hop|nightclub two step|polka)\b/gi;
const familyOf = (dance) => { const t = String(dance || "").trim(); for (const [f, re] of FAMILY) if (re.test(t)) return f; return ""; };
const kindOf = (name) => /scholar/i.test(name) ? "Scholarship" : /champ/i.test(name) ? "Championship" : "Multi-dance";
const heatMap = (d) => new Map((d.heats || []).map((h) => [h.n, h]));
const coupleSet = (h) => (h.entries || []).filter((e) => e.scratched !== true).map(coupleNum).sort().join(",");

// Suggest groupings staff can accept with one tap. Two signals, both "obvious":
// 1) heat names that say Championship / Scholarship (e.g. "Open Smooth Championship – Waltz"): consecutive heats with the same name once the dance is removed;
// 2) consecutive heats on the same day with different dances of one family (Smooth, Rhythm…) and exactly the same couples (2+ couples, 3+ dances).
function suggestMultis(d) {
  const used = new Set((d.multis || []).flatMap((m) => m.heats || []));
  const H = (d.heats || []).slice().sort((a, b) => a.n - b.n).filter((h) => !used.has(h.n) && !dancesOf(h));
  const out = [], taken = new Set();
  const label = (h) => [h.style, h.dance, h.level].filter(Boolean).join(" ");
  const base = (h) => label(h).replace(KNOWN_DANCES, " ").replace(/[()\[\]\/,–—:-]+/g, " ").replace(/\s+/g, " ").trim();
  for (let i = 0; i < H.length; i++) {
    const h = H[i]; if (taken.has(h.n) || !/champ|scholar/i.test(label(h))) continue;
    const b = base(h).toLowerCase(), run = [h];
    for (let j = i + 1; j < H.length; j++) { const x = H[j]; if (x.n !== run[run.length - 1].n + 1 && x.n - run[run.length - 1].n > 2) break; if (base(x).toLowerCase() === b && (x.day || "") === (h.day || "")) run.push(x); else if (/champ|scholar/i.test(label(x))) break; }
    if (run.length >= 2) { run.forEach((x) => taken.add(x.n)); out.push({ name: base(h).replace(/\b\w/g, (c) => c.toUpperCase()), heats: run.map((x) => x.n), dances: run.map((x) => (label(x).match(KNOWN_DANCES) || [x.dance])[0]), why: "Heat names say " + kindOf(base(h)) }); }
  }
  for (let i = 0; i < H.length; i++) {
    const h = H[i]; if (taken.has(h.n)) continue;
    const fam = familyOf(h.dance), cs = coupleSet(h);
    if (!fam || (h.entries || []).filter((e) => e.scratched !== true).length < 2) continue;
    const run = [h];
    for (let j = i + 1; j < H.length; j++) {
      const x = H[j], prev = run[run.length - 1];
      if (x.n !== prev.n + 1 || taken.has(x.n) || (x.day || "") !== (h.day || "") || familyOf(x.dance) !== fam || (x.style || "") !== (h.style || "") || run.some((r) => r.dance === x.dance) || coupleSet(x) !== cs) break;
      run.push(x);
    }
    if (run.length >= 3) { run.forEach((x) => taken.add(x.n)); out.push({ name: [h.style, fam, "Championship"].filter(Boolean).join(" "), heats: run.map((x) => x.n), dances: run.map((x) => x.dance), why: "Same " + run[0].entries.length + " couples dance " + run.length + " " + fam + " dances in a row" }); i += run.length - 1; }
  }
  return out.sort((a, b) => a.heats[0] - b.heats[0]);
}

// Overall result for one multi-dance event. marksFor(h) returns the marks record for heat h's final (or undefined).
function multiResult(d, m, marksFor) {
  const judges = d.judges || [], hm = heatMap(d);
  const dances = [], cats = [], byKey = new Map();
  for (const n of m.heats || []) {
    const h = hm.get(n);
    if (!h) { dances.push({ n, dance: "", missing: true, full: false, submitted: 0, of: judges.length }); continue; }
    if (roundOf(h).type === "semi") { dances.push({ n, dance: h.dance, semi: true, full: false, submitted: 0, of: judges.length }); continue; }
    const r = heatResult(d, h, marksFor(h));
    const submitted = r.judges.filter((j) => j.submitted).length;
    dances.push({ n, dance: h.dance, submitted, of: judges.length, contested: r.contested, full: !r.contested || (judges.length > 0 && !r.outstanding.length) });
    for (const c of r.cats) {
      let cat = byKey.get(c.key);
      if (!cat) { cat = { key: c.key, rows: new Map(), contested: 0 }; byKey.set(c.key, cat); cats.push(cat); }
      for (const x of c.couples) { let row = cat.rows.get(x.num); if (!row) { row = { num: x.num, lead: x.lead, follow: x.follow, counts: [], dances: 0 }; cat.rows.set(x.num, row); } row.dances++; }
      if (!c.contested) continue;
      cat.contested++;
      const sets = c.multi ? c.dances.flatMap((p) => (p.result ? Object.values(p.marks) : [])) : c.result ? Object.values(c.marks || {}) : [];
      for (const places of sets) places.forEach((num, i) => { const row = cat.rows.get(num); if (row) row.counts[i] = (row.counts[i] || 0) + 1; });
    }
  }
  const catsOut = cats.map((cat) => {
    const rk = rankByVotes([...cat.rows.values()]);
    if (!cat.contested) { rk.rows.forEach((r) => { r.place = rk.rows.length === 1 ? 1 : null; r.tie = false; }); return { key: cat.key, places: rk.places, rows: rk.rows, ties: false, uncontested: true }; }
    return { key: cat.key, places: rk.places, rows: rk.rows, ties: rk.ties };
  });
  const full = dances.filter((x) => x.full).length;
  return { id: m.id, name: m.name, kind: kindOf(m.name), heats: m.heats, dances, full, total: dances.length, complete: dances.length > 0 && full === dances.length, judges: judges.length, cats: catsOut };
}

module.exports = { autoStage, defaultRecall, multiDanceOf, isRecallStyle, scoreModeOf, catScores, judgeCats, scratchedNums, heatProblems, isSolo, dancesOf, danceLabel, rankByVotes, categoryOf, categories, roundOf, roundKey, skate, tallyRecalls, heatResult, coupleNum, suggestMultis, multiResult, familyOf, kindOf, isChampHeat, legacyEventKeys, catRecall, defaultRecallN };
