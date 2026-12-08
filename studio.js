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
  return studioName(person && person.studio) || DEFAULT_STUDIO;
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

// byStudent: Map of studentId -> { id, name, studio } (studio already resolved with studioOf)
function buildStudioHeats(data, byStudent) {
  const sessions = sessionsOf(data);
  const heats = [];
  for (const h of data.heats || []) {
    const couples = [];
    for (const e of h.entries || []) {
      // e.fads lists every roster person in the couple, so a couple of two students shows under both.
      const ids = [...new Set([e.studentId, ...(Array.isArray(e.fads) ? e.fads : [])].filter(Boolean))].filter((id) => byStudent && byStudent.get(id));
      const stu = ids.length ? byStudent.get(ids[0]) : null;
      if (!stu) continue;
      couples.push({
        lead: e.lead || "",
        follow: e.follow || "",
        studentId: stu.id,
        ...(ids.length > 1 ? { studentIds: ids } : {}),
        studentName: stu.name,
        studio: stu.studio,
        ...(e.scratched === true ? { scratched: true } : {}),
      });
    }
    if (!couples.length) continue;
    heats.push({
      n: h.n,
      dance: h.dance,
      style: h.style,
      level: h.level,
      time: h.time,
      minute: h.minute,
      day: h.day,
      ...(h.label ? { label: h.label } : {}), ...(h.ballroom ? { ballroom: h.ballroom } : {}), ...(Array.isArray(h.later) && h.later.length ? { later: h.later } : {}),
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
    if (studioSet) couples = couples.filter((c) => studioSet.has(c.studio));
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
};
