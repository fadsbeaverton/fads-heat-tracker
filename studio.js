// Studio master heat list helpers (pure). Blank dancer.studio defaults to Fred Astaire Beaverton
// so a comp works before anyone fills in Setup → Studios, and NWDC can set real studios later.
const DEFAULT_STUDIO = "Fred Astaire Beaverton";
const STUDIO_LAKE_OSWEGO = "Fred Astaire Lake Oswego";
const OREGON_STUDIOS = [
  { id: "beaverton", name: DEFAULT_STUDIO, short: "Beaverton", tag: "" },
  { id: "lo", name: STUDIO_LAKE_OSWEGO, short: "Lake Oswego", tag: "LO" },
];
const MAX_STUDIOS = 2;

function studiosForView(view) {
  const v = String(view || "beaverton").trim().toLowerCase();
  if (v === "both") return OREGON_STUDIOS.map((s) => s.name);
  if (v === "lo" || v === "lake oswego") return [STUDIO_LAKE_OSWEGO];
  return [DEFAULT_STUDIO];
}
function coupleStudioTag(studio, view) {
  if (String(view || "") !== "both") return "";
  return studio === STUDIO_LAKE_OSWEGO ? "LO" : "";
}
function emptyStudioMessage(view, count) {
  if (count) return "";
  if (String(view || "") === "lo") return "No Lake Oswego heats yet.";
  return "No heats match these filters.";
}

function studioName(v) {
  return String(v == null ? "" : v).trim().replace(/\s+/g, " ").slice(0, 80);
}
function studioOf(person) {
  const own = studioName(person && person.studio);
  if (own) return own;
  const hit = DEFAULT_STUDIO_PEOPLE.find((r) => nameKey(r.name) === nameKey(person && person.name));
  return (hit && studioName(hit.studio)) || DEFAULT_STUDIO;
}

function uniqueStudios(students) {
  const set = new Set((students || []).map(studioOf));
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function sessionsOf(data) {
  const ev = (data.events || []).filter((e) => e && e.from != null && e.to != null);
  if (ev.length) {
    return ev.map((e, i) => ({
      id: "e-" + String(e.title || i).toLowerCase().replace(/\s+/g, "-"),
      title: e.title || ("Session " + (i + 1)),
      from: Number(e.from),
      to: Number(e.to),
    }));
  }
  const nums = [...new Set((data.heats || []).map((h) => h.session).filter((s) => s != null))];
  if (nums.length <= 1) return [];
  return nums.slice().sort((a, b) => a - b).map((s) => ({ id: "s-" + s, title: "Session " + s, session: s }));
}

function heatSessionId(h, sessions) {
  if (!h || !sessions || !sessions.length) return "";
  const hit = sessions.find((s) => s.from != null && h.n >= s.from && h.n <= s.to);
  if (hit) return hit.id;
  const hit2 = sessions.find((s) => s.session != null && h.session === s.session);
  return hit2 ? hit2.id : "";
}

// ---- Per-person studio and role (configurable) ----
// comp.studioPeople = [{ name, studio, role: "student" | "staff" }] overrides the built-in FADS Oregon list below.
// A person's own `studio` field (Setup → Studios) wins over both. Blank and unlisted = Beaverton.
// Entry rule (Kacey): if a roster staff member is in the entry, the entry takes that staff member's studio
// (two staff from different studios: the entry is in both). With no staff (two students together), it takes the students' studios.
const DEFAULT_STUDIO_PEOPLE = [
  { name: "Larry Ludeking", studio: DEFAULT_STUDIO, role: "student" },
  { name: "Lars Ludeking", studio: DEFAULT_STUDIO, role: "student" },
  { name: "Brian McGahren", studio: DEFAULT_STUDIO, role: "student" },
  { name: "Suzanne Kavet", studio: STUDIO_LAKE_OSWEGO, role: "student" },
  { name: "Chelsea Blandford", studio: STUDIO_LAKE_OSWEGO, role: "student" },
  { name: "Kacey Bicking", studio: DEFAULT_STUDIO, role: "staff" },
  { name: "Megan Whetstone", studio: DEFAULT_STUDIO, role: "staff" },
  { name: "Alex Aillon", studio: STUDIO_LAKE_OSWEGO, role: "staff" },
  { name: "Jessi Aillon", studio: STUDIO_LAKE_OSWEGO, role: "staff" },
  { name: "Christopher Gee", studio: STUDIO_LAKE_OSWEGO, role: "staff" },
  { name: "Maile Crowder", studio: STUDIO_LAKE_OSWEGO, role: "staff" },
];
// Teacher credit: an entry where exactly these students dance together (no staff) is also on the teacher's own heat list.
const DEFAULT_TEACHER_CREDITS = [
  { students: ["Lars Ludeking", "Brian McGahren"], teacher: "Kacey Bicking" },
  { students: ["Larry Ludeking", "Brian McGahren"], teacher: "Kacey Bicking" }, // older spelling of Lars in earlier comp data
];
const nameKey = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

// Roster of the comp: id -> { id, name, studio, role }. Students default to role "student"; pros to "staff" only if flagged staff.
function rosterOf(data) {
  const cfg = new Map();
  for (const r of DEFAULT_STUDIO_PEOPLE) cfg.set(nameKey(r.name), r);
  for (const r of (data && Array.isArray(data.studioPeople) ? data.studioPeople : [])) if (r && r.name) cfg.set(nameKey(r.name), r);
  const byId = new Map(), byName = new Map();
  const add = (p, hint) => {
    if (!p || !p.id) return;
    const c = cfg.get(nameKey(p.name)) || {};
    const role = c.role || hint;
    const studio = studioName(p.studio) || studioName(c.studio) || DEFAULT_STUDIO;
    const rec = { id: p.id, name: p.name, studio, role };
    byId.set(p.id, rec);
    if (!byName.has(nameKey(p.name))) byName.set(nameKey(p.name), rec);
  };
  for (const s of (data && data.students) || []) add(s, "student");
  for (const p of (data && data.pros) || []) add(p, p.staff === true ? "staff" : "pro");
  return { byId, byName };
}

function entryRoster(e, roster) {
  const out = [], seen = new Set();
  const push = (rec) => { if (rec && !seen.has(rec.id)) { seen.add(rec.id); out.push(rec); } };
  for (const id of [e && e.studentId, e && e.proId, ...((e && Array.isArray(e.fads)) ? e.fads : [])]) if (id) push(roster.byId.get(id));
  push(roster.byName.get(nameKey(e && e.lead)));
  push(roster.byName.get(nameKey(e && e.follow)));
  return out;
}

// Studios this entry belongs to (0, 1 or 2 names). Empty when no roster person is in the entry.
function entryStudios(e, roster) {
  const people = entryRoster(e, roster).filter((p) => p.role === "staff" || p.role === "student");
  if (!people.length) return [];
  const staff = people.filter((p) => p.role === "staff");
  const src = staff.length ? staff : people;
  return [...new Set(src.map((p) => p.studio))];
}

function teacherCredits(data) {
  return data && Array.isArray(data.teacherCredits) ? data.teacherCredits : DEFAULT_TEACHER_CREDITS;
}
// True when this entry is the amateur couple named in a credit for this teacher (both students, nobody else from the roster).
function entryCreditedTo(e, teacherName, data, roster) {
  const t = nameKey(teacherName);
  for (const c of teacherCredits(data)) {
    if (!c || nameKey(c.teacher) !== t) continue;
    const want = new Set((c.students || []).map(nameKey));
    if (want.size < 2) continue;
    const got = new Set(entryRoster(e, roster).map((p) => nameKey(p.name)));
    if (got.size === want.size && [...want].every((n) => got.has(n))) return true;
  }
  return false;
}

// Studio view couples. Each couple gets `studios` (the studios its entry belongs to, by the entry rule) and `studio` (the first).
// studentIds = the roster students in the couple (for the student filter); staff-only couples have none.
function buildStudioHeats(data, byStudent) {
  const sessions = sessionsOf(data);
  const roster = rosterOf(data);
  const heats = [];
  for (const h of data.heats || []) {
    const couples = [];
    for (const e of h.entries || []) {
      const people = entryRoster(e, roster).filter((p) => p.role === "staff" || p.role === "student");
      if (!people.length) continue;
      const studios = entryStudios(e, roster);
      const stuIds = people.filter((p) => p.role === "student").map((p) => p.id);
      const first = people.find((p) => p.role === "student") || people[0];
      couples.push({
        lead: e.lead || "",
        follow: e.follow || "",
        studentId: stuIds[0] || "",
        ...(stuIds.length > 1 ? { studentIds: stuIds } : {}),
        studentName: first.name,
        ...(e.number != null && e.number !== "" ? { entryNumber: e.number } : {}),
        ...(e.level ? { level: e.level } : {}),
        studio: studios[0] || DEFAULT_STUDIO,
        ...(studios.length > 1 ? { studios } : {}),
        ...(e.scratched === true ? { scratched: true } : {}),
      });
    }
    if (!couples.length && !h.recall) continue; // recall spots have no couples yet but stay in the order
    heats.push({
      n: h.n,
      dance: h.dance,
      style: h.style,
      level: h.level,
      time: h.time,
      minute: h.minute,
      day: h.day,
      ...(h.label ? { label: h.label } : {}), ...(h.ballroom ? { ballroom: h.ballroom } : {}), ...(h.recall ? { recall: true, of: h.of } : {}), ...(Array.isArray(h.later) && h.later.length ? { later: h.later } : {}),
      sessionId: heatSessionId(h, sessions),
      couples,
    });
  }
  return { sessions, heats };
}

function filterStudioHeats(heats, opts) {
  const studios = (opts && opts.studios) || [];
  const studentId = opts && opts.studentId;
  const sessionId = opts && opts.sessionId;
  const studioSet = studios.length ? new Set(studios) : null;
  return (heats || []).map((h) => {
    if (sessionId && h.sessionId !== sessionId) return null;
    let couples = h.couples || [];
    if (studioSet) couples = couples.filter((c) => (c.studios || [c.studio]).some((x) => studioSet.has(x)));
    if (studentId) couples = couples.filter((c) => c.studentId === studentId || (c.studentIds || []).includes(studentId));
    if (!couples.length) return null;
    return { ...h, couples };
  }).filter(Boolean);
}

function studentsInHeats(heats) {
  const seen = new Map();
  for (const h of heats || []) {
    for (const c of h.couples || []) {
      if (c.studentId && !seen.has(c.studentId)) seen.set(c.studentId, { id: c.studentId, name: c.studentName, studio: c.studio });
      // (a couple of two roster students lists only its first student here; the staff page reads studentIds)
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// Select or deselect a studio; at most MAX_STUDIOS, and never drop the last selected one.
function toggleStudio(selected, name, max) {
  const cap = max == null ? MAX_STUDIOS : max;
  const cur = (selected || []).slice();
  const i = cur.indexOf(name);
  if (i >= 0) return cur.length <= 1 ? cur : cur.filter((x) => x !== name);
  if (cur.length >= cap) return cur.slice(1).concat(name);
  return cur.concat(name);
}

module.exports = {
  DEFAULT_STUDIO, STUDIO_LAKE_OSWEGO, OREGON_STUDIOS, studiosForView, coupleStudioTag, emptyStudioMessage,
  MAX_STUDIOS, studioName, studioOf, uniqueStudios, sessionsOf,
  heatSessionId, buildStudioHeats, filterStudioHeats, studentsInHeats, toggleStudio,
  DEFAULT_STUDIO_PEOPLE, DEFAULT_TEACHER_CREDITS, rosterOf, entryRoster, entryStudios, entryCreditedTo,
};
