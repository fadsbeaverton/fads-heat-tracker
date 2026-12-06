(function (root, factory) {
  const lib = factory();
  if (typeof module === "object" && module.exports) module.exports = lib;
  if (root) root.Conflicts = lib;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
// Heat-list conflict checker. Reusable by admin Setup and by a future heat builder/importer.
// findConflicts(data, { minGapMin }) -> { items, hard, warnings, counts, minGapMin }

const DEFAULT_MIN_GAP_MIN = 2;
const NUMBERS = (typeof require === "function" && typeof module === "object" && module.exports)
  ? require("./numbers")
  : (typeof globalThis !== "undefined" ? globalThis.Numbers : null);

function resolvedLeadNumber(p) {
  if (NUMBERS && typeof NUMBERS.leadNumberOf === "function") return NUMBERS.leadNumberOf(p);
  return p && p.number != null ? String(p.number).trim() : "";
}


function normName(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normNumber(v) {
  if (v == null || v === "") return "";
  const s = String(v).trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) return String(parseInt(s, 10));
  return s;
}

function isScratched(e) {
  return !e || e.scratched === true || e.scratch === true || e.out === true;
}

function isCostumeChange(b) {
  if (!b) return false;
  const s = [b.type, b.label, b.title, b.head, b.name].filter(Boolean).join(" ").toLowerCase();
  return s.includes("costume");
}

function isStyleName(s) {
  return /^(american\s+|international\s+)?(smooth|rhythm|latin|standard|ballroom|nightclub|cabaret|theatre?\s*arts|showcase)$/i.test(String(s || "").trim());
}

function listNames(names) {
  const a = (names || []).map((n) => String(n || "").trim()).filter(Boolean);
  if (!a.length) return "two leads";
  if (a.length === 1) return a[0];
  if (a.length === 2) return a[0] + " and " + a[1];
  return a.slice(0, -1).join(", ") + ", and " + a[a.length - 1];
}

function UF() {
  this.p = Object.create(null);
}
UF.prototype.add = function (k) { if (this.p[k] == null) this.p[k] = k; };
UF.prototype.find = function (k) {
  if (this.p[k] == null) this.p[k] = k;
  if (this.p[k] !== k) this.p[k] = this.find(this.p[k]);
  return this.p[k];
};
UF.prototype.union = function (a, b) {
  const pa = this.find(a), pb = this.find(b);
  if (pa !== pb) this.p[pa] = pb;
};

function mentionsOf(e) {
  return [
    { id: e.studentId, name: e.student || e.studentName || "" },
    { id: e.proId, name: e.pro || e.proName || "" },
    { id: "", name: e.lead || "" },
    { id: "", name: e.follow || "" },
  ];
}

function buildIndex(data) {
  const people = [...((data && data.students) || []), ...((data && data.pros) || [])];
  const byId = new Map();
  const byName = new Map();
  const uf = new UF();
  const display = Object.create(null);
  for (const p of people) {
    if (p && p.id) byId.set(p.id, p);
    const n = normName(p && p.name);
    if (n) {
      if (!byName.has(n)) byName.set(n, []);
      byName.get(n).push(p);
    }
  }
  function link(id, name) {
    const rec = (id && byId.get(id)) || null;
    const n = normName((rec && rec.name) || name);
    const keys = [];
    if (rec && rec.id) keys.push("id:" + rec.id);
    else if (id) keys.push("id:" + id);
    if (n) keys.push("name:" + n);
    if (!keys.length) return "";
    for (const k of keys) uf.add(k);
    for (let i = 1; i < keys.length; i++) uf.union(keys[0], keys[i]);
    const named = n ? byName.get(n) : null;
    if (named) {
      for (const p of named) {
        if (!p.id) continue;
        uf.add("id:" + p.id);
        uf.union(keys[0], "id:" + p.id);
      }
    }
    const root = uf.find(keys[0]);
    const label = (rec && rec.name) || (name && String(name).trim()) || (named && named[0] && named[0].name) || "";
    if (label && !display[root]) display[root] = label;
    return root;
  }
  for (const p of people) link(p.id, p.name);
  return { byId, byName, uf, display, link };
}

function sessionOf(h, events) {
  const n = Number(h && h.n);
  const ev = (events || []).find((e) => Number(e.from) <= n && n <= Number(e.to));
  if (ev && ev.title && String(ev.title).trim()) return String(ev.title).trim();
  const session = String((h && h.session) || "").trim();
  if (session && isStyleName(session)) return session;
  const style = String((h && h.style) || "").trim();
  if (style && isStyleName(style)) return style;
  return "";
}

function isAdjacentHeats(a, b, heats) {
  const lo = Math.min(a.n, b.n), hi = Math.max(a.n, b.n);
  return !(heats || []).some((h) => h.n > lo && h.n < hi);
}

function costumeBetween(aN, bN, breaks) {
  const lo = Math.min(aN, bN), hi = Math.max(aN, bN);
  return (breaks || []).some((br) => {
    if (!isCostumeChange(br)) return false;
    const after = Number(br.afterHeat);
    return after >= lo && after < hi;
  });
}

function sameDay(a, b) {
  const da = a.day != null && a.day !== "" ? String(a.day) : "";
  const db = b.day != null && b.day !== "" ? String(b.day) : "";
  if (!da || !db) return true;
  return da === db;
}

function gapMinutes(data, opts) {
  const raw = opts && opts.minGapMin != null ? opts.minGapMin
    : data && data.conflictMinGapMin != null ? data.conflictMinGapMin
    : DEFAULT_MIN_GAP_MIN;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_GAP_MIN;
}

function findConflicts(data, opts) {
  data = data || {};
  opts = opts || {};
  const minGapMin = gapMinutes(data, opts);
  const heats = (data.heats || []).slice().sort((a, b) => (a.n || 0) - (b.n || 0));
  const events = data.events || [];
  const breaks = data.breaks || [];
  const index = buildIndex(data);
  const items = [];

  const byNum = new Map();
  for (const p of [...(data.students || []), ...(data.pros || [])]) {
    const num = normNumber(resolvedLeadNumber(p));
    if (!num) continue;
    const key = index.link(p.id, p.name);
    if (!byNum.has(num)) byNum.set(num, new Map());
    const g = byNum.get(num);
    if (!g.has(key)) g.set(key, (p.name || "").trim() || "a lead");
  }
  for (const [num, g] of byNum) {
    if (g.size < 2) continue;
    const names = [...g.values()];
    const firstId = [...g.keys()].map((k) => (k.startsWith("id:") ? k.slice(3) : "")).find(Boolean)
      || [...(data.students || []), ...(data.pros || [])].find((p) => normNumber(p.number) === num && p.id);
    items.push({
      severity: "hard",
      rule: "dup-lead-number",
      text: "Lead number " + num + " is assigned to " + listNames(names) + ".",
      heats: [],
      names,
      jump: { tab: "numbers", id: (firstId && firstId.id) || firstId || "" },
    });
  }

  const dancerHeats = new Map();
  for (const h of heats) {
    const entries = (h.entries || []).filter((e) => !isScratched(e));
    const byCouple = new Map();
    for (const e of entries) {
      const c = normNumber(e.couple);
      if (!c) continue;
      if (!byCouple.has(c)) byCouple.set(c, 0);
      byCouple.set(c, byCouple.get(c) + 1);
    }
    for (const [c, count] of byCouple) {
      if (count < 2) continue;
      items.push({
        severity: "hard",
        rule: "dup-couple",
        text: count === 2
          ? ("Heat " + h.n + " - Couple number " + c + " is used twice.")
          : ("Heat " + h.n + " - Couple number " + c + " is used " + count + " times."),
        heats: [h.n],
        names: [],
        jump: { tab: "heats", n: h.n },
      });
    }

    const inHeat = new Map(); // root -> { name, entries: Set }
    entries.forEach((e, i) => {
      for (const m of mentionsOf(e)) {
        if (!m.id && !String(m.name || "").trim()) continue;
        const key = index.link(m.id, m.name);
        if (!key) continue;
        if (!inHeat.has(key)) inHeat.set(key, { name: index.display[key] || String(m.name || "").trim() || "A dancer", entries: new Set() });
        const rec = inHeat.get(key);
        rec.entries.add(i);
        if (!rec.name && (m.name || (m.id && index.byId.get(m.id)))) rec.name = index.display[key] || String(m.name || "").trim();
      }
    });
    for (const [key, rec] of inHeat) {
      if (rec.entries.size >= 2) {
        const n = rec.entries.size;
        items.push({
          severity: "hard",
          rule: "same-person",
          text: n === 2
            ? ("Heat " + h.n + " - " + rec.name + " is in two couples.")
            : ("Heat " + h.n + " - " + rec.name + " is in " + n + " couples."),
          heats: [h.n],
          names: [rec.name],
          jump: { tab: "heats", n: h.n },
        });
      }
      if (!dancerHeats.has(key)) dancerHeats.set(key, { name: rec.name, heats: [] });
      const d = dancerHeats.get(key);
      if (!d.name) d.name = rec.name;
      if (!d.heats.some((x) => x.n === h.n)) {
        d.heats.push({
          n: h.n,
          minute: h.minute,
          time: h.time,
          day: h.day,
          style: h.style,
          session: h.session,
        });
      }
    }
  }

  for (const d of dancerHeats.values()) {
    const list = d.heats.slice().sort((a, b) => (a.n || 0) - (b.n || 0));
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i], b = list[i + 1];
      if (!sameDay(a, b)) continue;
      const adjacent = isAdjacentHeats(a, b, heats);
      const costume = adjacent && costumeBetween(a.n, b.n, breaks);
      const sessA = sessionOf(a, events), sessB = sessionOf(b, events);
      const styleChange = adjacent && sessA && sessB && sessA.toLowerCase() !== sessB.toLowerCase();
      if (costume) {
        items.push({
          severity: "warn",
          rule: "costume-change",
          text: "Heats " + a.n + "–" + b.n + " - " + d.name + " dances again right after the costume change.",
          heats: [a.n, b.n],
          names: [d.name],
          jump: { tab: "heats", n: a.n },
        });
        continue;
      }
      if (styleChange) {
        items.push({
          severity: "warn",
          rule: "style-change",
          text: "Heats " + a.n + "–" + b.n + " - " + d.name + " goes from " + sessA + " into " + sessB + " with no time to change.",
          heats: [a.n, b.n],
          names: [d.name],
          jump: { tab: "heats", n: a.n },
        });
        continue;
      }
      if (a.minute == null || b.minute == null) continue;
      const gap = Number(b.minute) - Number(a.minute);
      if (!Number.isFinite(gap) || gap < 0 || gap >= minGapMin) continue;
      const pretty = gap === 1 ? "1 minute" : gap === 0 ? "no time" : gap + " minutes";
      items.push({
        severity: "warn",
        rule: "tight-time",
        text: "Heats " + a.n + "–" + b.n + " - " + d.name + " has heats " + pretty + " apart.",
        heats: [a.n, b.n],
        names: [d.name],
        jump: { tab: "heats", n: a.n },
      });
    }
  }

  const rank = { "same-person": 0, "dup-couple": 1, "dup-lead-number": 2, "costume-change": 3, "style-change": 4, "tight-time": 5 };
  items.sort((a, b) => {
    const sa = a.severity === "hard" ? 0 : 1, sb = b.severity === "hard" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ra = rank[a.rule] != null ? rank[a.rule] : 9, rb = rank[b.rule] != null ? rank[b.rule] : 9;
    if (ra !== rb) return ra - rb;
    const na = (a.heats && a.heats[0]) || 0, nb = (b.heats && b.heats[0]) || 0;
    if (na !== nb) return na - nb;
    return String(a.text).localeCompare(String(b.text));
  });

  const hard = items.filter((x) => x.severity === "hard");
  const warnings = items.filter((x) => x.severity !== "hard");
  return {
    minGapMin,
    items,
    hard,
    warnings,
    counts: { hard: hard.length, warnings: warnings.length, total: items.length },
  };
}

return { findConflicts, DEFAULT_MIN_GAP_MIN, normName, isCostumeChange };


});
