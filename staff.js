// Who can sign in on the staff name picker (no code). Kacey named these six for the Holiday Dance Classic;
// a per-person staff flag in Setup overrides the default. Names are matched case-insensitively; the stored spelling is left alone.
const DEFAULT_STAFF_NAMES = [
  "Alex Aillon",
  "Jessi Aillon",
  "Maile Crowder",
  "Christopher Gee",
  "Kacey Bicking",
  "Megan Whetstone",
];
const DEFAULT_STAFF = new Set(DEFAULT_STAFF_NAMES.map((n) => n.trim().toLowerCase()));

function parseStaffFlag(v) {
  if (v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  const s = String(v == null ? "" : v).trim().toLowerCase();
  if (s === "true" || s === "yes" || s === "on" || s === "1" || s === "staff") return true;
  if (s === "false" || s === "no" || s === "off" || s === "0") return false;
  return null;
}

function isStaffPerson(p) {
  if (!p) return false;
  const flagged = p.staff === true || p.staff === false ? p.staff : parseStaffFlag(p.staff);
  if (flagged === true) return true;
  if (flagged === false) return false;
  return DEFAULT_STAFF.has(String(p.name || "").trim().toLowerCase());
}

function peopleOf(data) {
  return [...(data && data.students) || [], ...((data && data.pros) || [])];
}

function staffList(data) {
  const seen = new Set(), out = [];
  for (const p of peopleOf(data)) {
    if (!isStaffPerson(p)) continue;
    const k = String(p.name || "").trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ id: p.id, name: p.name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function findStaff(data, id, name) {
  const people = peopleOf(data);
  const sid = String(id || "").trim();
  if (sid) {
    const p = people.find((x) => x.id === sid);
    return isStaffPerson(p) ? p : null;
  }
  const n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  const hits = [];
  const seen = new Set();
  for (const p of people) {
    if (!isStaffPerson(p) || p.name.trim().toLowerCase() !== n) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    hits.push(p);
  }
  return hits.length === 1 ? hits[0] : null;
}

module.exports = { DEFAULT_STAFF_NAMES, parseStaffFlag, isStaffPerson, staffList, findStaff };
