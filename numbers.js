(function (root, factory) {
  const lib = factory();
  if (typeof module === "object" && module.exports) module.exports = lib;
  if (root) root.Numbers = lib;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
// Lead numbers come from each comp's own entries (competitor numbers) or from a number saved on a person's record in Setup.
// No names or numbers are baked in here.

const DEFAULT_LEAD_NUMBERS = [];

const DEFAULT_BY_NAME = new Map(
  DEFAULT_LEAD_NUMBERS.map((x) => [String(x.name).trim().toLowerCase(), String(x.number)])
);

function nameParts(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: "", last: "" };
  if (parts.length === 1) return { first: parts[0], last: parts[0] };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

function compareLeads(a, b) {
  const pa = nameParts(typeof a === "string" ? a : (a && a.name) || "");
  const pb = nameParts(typeof b === "string" ? b : (b && b.name) || "");
  const last = pa.last.localeCompare(pb.last, undefined, { sensitivity: "base" });
  if (last) return last;
  return pa.first.localeCompare(pb.first, undefined, { sensitivity: "base" });
}

function defaultNumberFor(name) {
  const k = String(name || "").trim().toLowerCase();
  return (k && DEFAULT_BY_NAME.get(k)) || "";
}

function ownNumber(p) {
  if (!p || p.number == null) return "";
  const s = String(p.number).trim();
  return s;
}

function leadNumberOf(p) {
  return ownNumber(p) || defaultNumberFor(p && p.name) || "";
}

function leadNumberForName(name, data) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return "";
  if (data) {
    const rec = [...((data.students) || []), ...((data.pros) || [])].find((x) => String(x.name || "").trim().toLowerCase() === n);
    if (rec) return leadNumberOf(rec);
  }
  return defaultNumberFor(name);
}

function applyDefaultLeadNumbers(data) {
  if (!data) return data;
  for (const p of [...(data.students || []), ...(data.pros || [])]) {
    if (ownNumber(p)) continue;
    const n = defaultNumberFor(p && p.name);
    if (n) p.number = n;
  }
  return data;
}

function peopleWithLeadNumbers(data) {
  const seen = new Map();
  const add = (name, rec) => {
    const key = String(name || "").trim().toLowerCase();
    if (!key || seen.has(key)) return;
    const display = (rec && rec.name) || String(name || "").trim();
    seen.set(key, { id: rec ? rec.id : "", name: display, number: rec ? leadNumberOf(rec) : defaultNumberFor(name) });
  };
  for (const p of (data && data.pros) || []) add(p.name, p);
  for (const s of (data && data.students) || []) {
    if (defaultNumberFor(s.name) || ownNumber(s)) add(s.name, s);
  }
  for (const h of (data && data.heats) || []) {
    for (const e of h.entries || []) {
      const name = String(e.lead || "").trim();
      if (!name) continue;
      const rec = [...((data.students) || []), ...((data.pros) || [])].find((x) => String(x.name || "").trim().toLowerCase() === name.toLowerCase());
      add(name, rec || { name });
    }
  }
  return [...seen.values()].sort(compareLeads);
}

return {
  DEFAULT_LEAD_NUMBERS,
  START_NUMBER: 100,
  nameParts,
  compareLeads,
  defaultNumberFor,
  leadNumberOf,
  leadNumberForName,
  applyDefaultLeadNumbers,
  peopleWithLeadNumbers,
};


});
