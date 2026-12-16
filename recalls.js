// Later rounds as their own spots in the running order.
// A heat with `later: ["Wednesday 9:02 PM", ...]` gets one extra item per later round, inserted at that day/time (after the heats at the
// same minute): { recall: true, of: <n of the heat>, label: "Heat 390 · Recall", entries: [] }. Heats are renumbered (n = position) and
// keep `src` = their n before the insert, so old numbers (day-of backups, saved floor) can be mapped. Runs once per comp (d.recallsInserted).
const toMin = (t) => {
  const m = String(t || "").match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
  if (!m) return null;
  return ((+m[1] % 12) + (m[3].toUpperCase() === "P" ? 12 : 0)) * 60 + +m[2];
};
const parseLater = (s) => {
  const m = String(s || "").trim().match(/^(?:([A-Za-z]+)\s+)?(\d{1,2}:\d{2}\s*[AP]M)$/i);
  if (!m) return null;
  const minute = toMin(m[2]);
  return minute == null ? null : { day: m[1] || "", time: m[2].toUpperCase().replace(/\s+/g, " "), minute };
};
// Round names: use what the data says ("Quarter-final Round" -> Semi-final, Final; "... Semi-final Round" -> Final), else Recall / Recall 1, 2, 3.
function roundNames(h, count) {
  const st = String(h.style || "");
  if (/quarter/i.test(st)) return count === 2 ? ["Semi-final", "Final"] : count === 1 ? ["Semi-final"] : null;
  if (/semi/i.test(st) && count === 1) return ["Final"];
  return null;
}
const sameHeatAsNext = (a, b) => !!(a && b && a.ballroom && b.ballroom && a.label && a.label === b.label && String(a.day || "") === String(b.day || ""));

function insertRecalls(d) {
  if (!d || !Array.isArray(d.heats) || d.recallsInserted) return null;
  const old = d.heats, dayOrder = [];
  for (const h of old) if (h.day && !dayOrder.includes(h.day)) dayOrder.push(h.day);
  const di = (day) => { const i = dayOrder.indexOf(day); return i < 0 ? 0 : i; };
  const ins = [], seen = new Set();
  old.forEach((h, i) => {
    const later = Array.isArray(h.later) ? h.later : [];
    const names = roundNames(h, later.length);
    later.forEach((s, k) => {
      const p = parseLater(s); if (!p) return;
      const day = p.day || h.day, base = h.label || "Heat " + h.n;
      const key = base + "|" + day + "|" + p.time; if (seen.has(key)) return; seen.add(key); // Ballroom A and B of one heat list the same round once
      let j = i + 1; while (j < old.length && sameHeatAsNext(old[j - 1], old[j])) j++; // after the whole split heat
      while (j < old.length && (di(old[j].day) < di(day) || (old[j].day === day && old[j].minute <= p.minute))) j++;
      const name = names ? names[k] : later.length > 1 ? "Recall " + (k + 1) : "Recall";
      ins.push({ at: j, minute: p.minute, i, k, item: { n: 0, style: "", dance: h.dance || "", level: h.level || "", age: h.age || "", session: h.session, day, minute: p.minute, time: p.time, label: base + " · " + name, recall: true, ofSrc: h.n, entries: [] } });
    });
  });
  ins.sort((a, b) => a.at - b.at || a.minute - b.minute || a.i - b.i || a.k - b.k);
  const out = []; let q = 0;
  old.forEach((h, idx) => {
    while (q < ins.length && ins[q].at <= idx) out.push(ins[q++].item);
    out.push(h);
  });
  while (q < ins.length) out.push(ins[q++].item);
  const map = [0]; // old n -> new n
  const oldN = new Map(old.map((h) => [h, h.n]));
  out.forEach((h, idx) => { if (oldN.has(h)) { h.src = oldN.get(h); map[h.src] = idx + 1; if (Array.isArray(h.later) && h.later.length) h.laterRounds = h.later.slice(); delete h.later; } h.n = idx + 1; }); // later-round times kept as h.laterRounds for judging (recall rounds)
  for (const h of out) if (h.recall) { h.of = map[h.ofSrc]; delete h.ofSrc; }
  const m = (n) => (map[n] != null ? map[n] : n);
  d.heats = out;
  for (const b of d.breaks || []) if (b.afterHeat != null) b.afterHeat = m(b.afterHeat);
  for (const a of d.awards || []) if (a.afterHeat != null) a.afterHeat = m(a.afterHeat);
  for (const x of [...(d.events || []), ...(d.schedule || [])]) if (x.afterHeat != null) x.afterHeat = m(x.afterHeat);
  const ranged = [...(d.events || []), ...(d.schedule || [])].filter((x) => x.from != null && x.to != null);
  for (const ev of ranged) { ev.from = m(ev.from); ev.to = m(ev.to); }
  for (const ev of ranged) { // recalls that sit right after a session's last heat stay inside that session
    const nextFrom = Math.min(...ranged.filter((x) => x.from > ev.to).map((x) => x.from), out.length + 1);
    while (ev.to + 1 < nextFrom && out[ev.to] && out[ev.to].recall) ev.to++;
  }
  for (const mu of d.multis || []) mu.heats = (mu.heats || []).map(m);
  d.recallsInserted = true;
  return { map, added: ins.length };
}
// n in a pre-recall numbering (old floor, day-of backup) -> n now. Heats keep `src`, so this works on any comp that went through insertRecalls.
function fromOld(heats, n) {
  const h = (heats || []).find((x) => x.src === n);
  return h ? h.n : n;
}
module.exports = { insertRecalls, parseLater, fromOld, roundNames };
