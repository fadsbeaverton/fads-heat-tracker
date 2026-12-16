// Judge sheet checks and NDCA proficiency scores. Shared by the judge page, the admin Results screen and the server.
// NDCA Rule Book (Nov 2026) VI: proficiency scores for single dances and solo/formation performances are 90–99:
// 90–93 Room for Improvement, 94–96 Well Done, 97–99 Excellent. Discrepancies in marks go to the Chairman of Adjudicators.
(function (root) {
  const BANDS = [[90, 93, "Room for Improvement"], [94, 96, "Well Done"], [97, 99, "Excellent"]];
  const isScore = (v) => v !== "" && v != null && typeof v !== "boolean" && Number.isInteger(Number(v)) && Number(v) >= 90 && Number(v) <= 99;
  // Band for a score or an average (averages are rounded to the nearest whole number first: 93.5 → 94 → Well Done).
  function band(s) { if (s == null || s === "" || isNaN(Number(s))) return ""; const x = Math.round(Number(s)); for (const [a, b, l] of BANDS) if (x >= a && x <= b) return l; return ""; }
  // Average of valid scores, to one decimal: { avg, band, n } or null.
  function average(list) {
    const xs = (list || []).filter(isScore).map(Number);
    if (!xs.length) return null;
    const avg = Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
    return { avg, band: band(avg), n: xs.length };
  }
  const hasAny = (o) => o != null && (typeof o !== "object" ? o !== "" && o !== false : Array.isArray(o) ? o.length > 0 : Object.values(o).some(hasAny));
  const list = (xs) => "#" + xs.join(", #");
  // Problems in one judge's marks for one heat.
  // heat: { round: { type, recall }, dances: [names] | null, cats: [{ key, couples: [{ num }], scores: "required" | "optional" | null }] }
  // cats: the judge's marks ({ <category>: { places | recalls | dances, scores } }).
  // opts.final: report incomplete sheets too (on submit / on the admin screen). opts.scratched: scratched couple numbers.
  // Returns [{ type, block, text }]; block = must be fixed before submit, otherwise the judge can confirm and submit.
  function sheetProblems(heat, cats, opts) {
    opts = opts || {}; cats = cats || {};
    const out = [], push = (type, block, text) => out.push({ type, block, text });
    const scratched = new Set((opts.scratched || []).map(String));
    const semi = !!(heat.round && heat.round.type === "semi");
    const known = new Set((heat.cats || []).map((c) => c.key));
    const all = new Set((heat.cats || []).flatMap((c) => c.couples.map((x) => String(x.num))));
    for (const [k, m] of Object.entries(cats)) if (!known.has(k) && hasAny(m)) push("unknown-category", false, "Marks for “" + k + "”, which isn't a category in this heat now. They are left out.");
    const strays = (where, xs, nums) => {
      const bad = [...new Set(xs.filter((x) => !nums.includes(x)))];
      const scr = bad.filter((x) => scratched.has(x)), other = bad.filter((x) => !scratched.has(x) && !all.has(x)), wrong = bad.filter((x) => !scratched.has(x) && all.has(x));
      if (scr.length) push("scratched", false, where + list(scr) + (scr.length > 1 ? " are" : " is") + " scratched but marked.");
      if (other.length) push("not-in-heat", false, where + list(other) + (other.length > 1 ? " aren't" : " isn't") + " in this heat.");
      if (wrong.length) push("not-in-heat", false, where + list(wrong) + (wrong.length > 1 ? " are" : " is") + " in a different category.");
    };
    const dups = (xs) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
    for (const c of heat.cats || []) {
      const nums = c.couples.map((x) => String(x.num)), m = cats[c.key] || {};
      if (nums.length >= 2) {
        const sets = heat.dances ? heat.dances.map((d) => [d, ((m.dances || {})[d]) || {}]) : [[null, m]];
        for (const [dn, v] of sets) {
          const where = c.key + (dn ? " · " + dn : "") + ": ";
          if (semi) {
            const rec = (v.recalls || []).map(String), tgt = Math.min(c.recall != null ? c.recall : heat.round.recall, nums.length);
            const d = dups(rec); if (d.length) push("recall-dup", true, where + list(d) + " recalled twice.");
            strays(where, rec, nums);
            const got = new Set(rec.filter((x) => nums.includes(x))).size;
            if (got !== tgt && (opts.final || got > 0)) push("recall-count", false, where + got + " recalled. This heat asks for " + tgt + ".");
          } else {
            const pl = (v.places || []).map(String);
            const d = dups(pl); if (d.length) push("places-dup", true, where + list(d) + " placed more than once.");
            strays(where, pl, nums);
            const got = new Set(pl.filter((x) => nums.includes(x)));
            if (got.size < nums.length && (opts.final || got.size > 0)) push("places-missing", true, where + got.size + " of " + nums.length + " placed. Missing " + list(nums.filter((x) => !got.has(x))) + ".");
          }
        }
      }
      if (c.scores) {
        const where = c.key + ": ", sc = (m.scores && typeof m.scores === "object") ? m.scores : {};
        const keys = Object.keys(sc).filter((k) => sc[k] !== "" && sc[k] != null);
        strays(where, keys, nums);
        const badS = keys.filter((k) => nums.includes(k) && !isScore(sc[k]));
        if (badS.length) push("score-range", true, where + badS.map((k) => "#" + k + " has " + sc[k]).join(", ") + ". Scores are whole numbers 90–99.");
        if (c.scores === "required") {
          const miss = nums.filter((x) => !isScore(sc[x]));
          if (miss.length && (opts.final || keys.length)) push("score-missing", true, where + "no score for " + list(miss) + ".");
        }
      }
    }
    return out;
  }
  const api = { BANDS, isScore, band, average, sheetProblems };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.JudgeChecks = api;
})(typeof window !== "undefined" ? window : globalThis);
