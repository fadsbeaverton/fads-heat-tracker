// Ballroom live-heat server: zero dependencies, Server-Sent Events for live push.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto"), zlib = require("zlib");
const store = require("./comp-store");
const judging = require("./judging");
const autofill = require("./autofill");
const JudgeChecks = require("./public/judge-checks.js");
const A = require("./alerts");
const PUSH = require("./push");
const STUDIO = require("./studio");
const STAFF = require("./staff");
const NUMBERS = require("./numbers");
const FLOOR = require("./floor");
let DATA = store.load();
autofill.markLaterRoles(DATA);
const PORT = Number(process.env.PORT || 8787);
const PIN = String(process.env.STAFF_PIN || "2468");
const STAFF_TOKEN = String(process.env.STAFF_TOKEN || ""); // unguessable /staff/<token> link; set in the Render env so it survives free-plan sleep; never hardcode
const EMCEE_TOKEN = String(process.env.EMCEE_TOKEN || ""); // unguessable /emcee/<token> link; same as STAFF_TOKEN (Render env, not disk)
let emceeBusyUntil = 0; // ignore a second Next/Back within 1s (double-tap guard)
let emceeAnnBusyUntil = 0; // separate 1s guard so Post doesn't block Next, and vice versa

const STATE_FILE = path.join(__dirname, "state.json");
const PUB = path.join(__dirname, "public");

let state = { currentHeat: 1, awardsAfter: null, announcement: "", announcedAt: null, updatedAt: Date.now(), version: 1, dataVersion: 1 };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) }; } catch {}
if (state.dataVersion == null) state.dataVersion = 1;
if (!Array.isArray(state.announcements)) state.announcements = state.announcement ? [{ id: String(state.announcedAt || Date.now()), text: state.announcement, at: state.announcedAt || Date.now() }] : [];
const save = () => fs.writeFile(STATE_FILE, JSON.stringify(state), () => {});
// Judge marks: { "<heat>:<final|semi>": { n, round, judges: { <judgeId>: { submitted, at, cats: { <category>: { places: [nums] } | { recalls: [nums] } } } } } }
// A category may also carry proficiency scores { scores: { <num>: 90–99 } } next to its places/recalls (or alone for a single couple or a solo).
// Kept in marks.json next to state.json. Like state.json this is wiped when a free Render instance sleeps or redeploys,
// so staff can download a backup and judges' phones re-send their own submitted marks when they reconnect.
const MARKS_FILE = path.join(__dirname, "marks.json");
let MARKS = {};
try { MARKS = JSON.parse(fs.readFileSync(MARKS_FILE, "utf8")) || {}; } catch {}
if (store.lastRecallMap) { // recall spots were just inserted: move the saved floor, timestamps and judge marks to the new heat numbers
  const M = store.lastRecallMap, mp = (n) => (M[n] != null ? M[n] : n), keyed = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [String(mp(Number(k))), v]));
  if (state.currentHeat) state.currentHeat = mp(state.currentHeat);
  if (state.awardsAfter != null) state.awardsAfter = mp(state.awardsAfter);
  if (state.heatStartedAt) state.heatStartedAt = keyed(state.heatStartedAt);
  if (state.breakStartedAt) state.breakStartedAt = keyed(state.breakStartedAt);
  MARKS = Object.fromEntries(Object.entries(MARKS).map(([k, v]) => { const [n, ...r] = k.split(":"); const nn = mp(Number(n)); if (v && v.n != null) v.n = nn; return [[nn, ...r].join(":"), v]; }));
  fs.writeFileSync(MARKS_FILE, JSON.stringify(MARKS)); fs.writeFileSync(STATE_FILE, JSON.stringify(state));
}
const overall = () => (DATA.multis || []).map((m) => judging.multiResult(DATA, m, (h) => marksOf(h)));
const multiHeats = () => DATA.heats.filter((h) => judging.dancesOf(h)).map((h) => judging.heatResult(DATA, h, marksOf(h)));
const afCtx = () => ({ DATA, MARKS, marksOf });
// Auto-fill the linked next round after judges submit a recall round. Bumps dataVersion when a roster changed.
function runAutofill(h) {
  try {
    const changed = h ? autofill.applyFrom(afCtx(), h) : autofill.applyAll(afCtx());
    // a filled Semi-final may itself feed a Final later; nothing to do until its own judges submit
    if (changed) touchData();
    return changed;
  } catch (e) { console.error("autofill", e.message); return false; }
}
const saveMarks = () => { state.marksVersion = (state.marksVersion || 0) + 1; fs.writeFile(MARKS_FILE, JSON.stringify(MARKS), () => {}); };
// Judges sign in with their name only (as entered in Setup), ignoring case and extra spaces. No judge codes.
const normJudgeName = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const judgeByCode = (code) => {
  const raw = String(code || "").trim();
  if (!raw) return null;
  const nm = normJudgeName(raw);
  return (DATA.judges || []).find((j) => normJudgeName(j.name) === nm) || null;
};
const judgeCred = (url, b) => (url && (url.searchParams.get("name") || url.searchParams.get("code"))) || (b && (b.name || b.code)) || ""; // ?code= / body.code carry the judge's NAME (older links and the judge page send it there)
const heatN = (n) => DATA.heats.find((h) => h.n === parseInt(n, 10)) || null;
// Setup warning (not a block): an event final with more than 8 couples, the NDCA maximum.
function eventWarnings(h) {
  if (h.recall || judging.roundOf(h).type === "semi" || !judging.isChampHeat(h)) return [];
  const cats = judging.judgeCats(DATA, h);
  return cats.filter((c) => c.couples.length > 8).map((c) => (cats.length > 1 ? c.key + ": " : "") + "final has " + c.couples.length + " couples. NDCA finals have at most 8.");
}
// Marks saved under an old category name ("Closed") of a champ/scholarship event now judged under its event name: move them over.
function marksOf(h) {
  const rec = MARKS[judging.roundKey(h)];
  if (!rec || !rec.judges || !judging.legacyEventKeys(DATA, h).size) return rec;
  const judges = {};
  for (const [jid, m] of Object.entries(rec.judges)) judges[jid] = m && m.cats ? { ...m, cats: migrateCats(h, m.cats) } : m;
  return { ...rec, judges };
}
function migrateCats(h, cats) {
  const legacy = judging.legacyEventKeys(DATA, h);
  if (!legacy.size || !cats || typeof cats !== "object") return cats;
  const out = { ...cats };
  for (const [old, ev] of legacy) if (out[old] && !out[ev]) { out[ev] = out[old]; delete out[old]; }
  return out;
}
// Validate a judge's marks against the heat's categories; returns cleaned cats or throws.
function cleanMarks(h, cats, final) {
  const round = judging.roundOf(h), out = {};
  for (const c of judging.judgeCats(DATA, h)) {
    const nums = c.couples.map((x) => x.num), m = (cats || {})[c.key] || {};
    let sc = null; // proficiency scores: whole numbers 90–99 for couples in this category
    if (c.scores) {
      sc = {};
      const src = m.scores && typeof m.scores === "object" ? m.scores : {};
      for (const [num, v] of Object.entries(src)) {
        if (!nums.includes(String(num)) || v === "" || v == null) continue;
        if (!JudgeChecks.isScore(v)) throw new Error("Scores are whole numbers from 90 to 99 (#" + num + " in " + c.key + ")");
        sc[num] = Number(v);
      }
      if (final && c.scores === "required") { const miss = nums.filter((x) => sc[x] == null); if (miss.length) throw new Error("Give every couple a score in " + c.key + " (missing #" + miss.join(", #") + ")"); }
      if (!Object.keys(sc).length) sc = null;
    }
    if (c.couples.length < 2) { if (sc) out[c.key] = { scores: sc }; continue; }
    const dances = judging.dancesOf(h);
    if (dances) { // multi-dance heat: one set of marks per dance
      const src = m.dances || {}, per = {};
      for (const dn of dances) {
        const v = src[dn] || {};
        if (round.type === "semi") per[dn] = { recalls: [...new Set((v.recalls || []).map(String))].filter((x) => nums.includes(x)) };
        else {
          const pl = [...new Set((v.places || []).map(String))].filter((x) => nums.includes(x));
          if (final && pl.length !== nums.length) throw new Error(`Place every couple in ${c.key}, ${dn} (${pl.length} of ${nums.length})`);
          per[dn] = { places: pl };
        }
      }
      out[c.key] = { dances: per };
      if (sc) out[c.key].scores = sc;
      continue;
    }
    if (round.type === "semi") {
      const rec = [...new Set((m.recalls || []).map(String))].filter((x) => nums.includes(x));
      out[c.key] = { recalls: rec };
    } else {
      const pl = [...new Set((m.places || []).map(String))].filter((x) => nums.includes(x));
      if (final && pl.length !== nums.length) throw new Error(`Place every couple in ${c.key} (${pl.length} of ${nums.length})`);
      out[c.key] = { places: pl };
    }
    if (sc) out[c.key].scores = sc;
  }
  return out;
}
function judgeHeat(j, h) {
  const rec = marksOf(h);
  const mine = rec && rec.judges && rec.judges[j.id];
  return { n: h.n, heatLabel: h.label || "", dance: h.dance, label: judging.danceLabel(h), dances: judging.dancesOf(h), style: h.style, time: h.time, day: h.day, round: judging.roundOf(h), key: judging.roundKey(h), total: DATA.heats.length,
    multi: judging.multiDanceOf(DATA, h), cats: judging.judgeCats(DATA, h), legacyCats: Object.fromEntries(judging.legacyEventKeys(DATA, h)), scratched: judging.scratchedNums(h), mine: mine ? { submitted: !!mine.submitted, at: mine.at, cats: mine.cats } : null };
}

// Public data: the heat program only (no students, no entries, no codes). Full data needs the staff PIN.
// Scheduled breaks (awards, lunch, dinner, short breaks…) as clients show them.
const breakPub = (b) => ({ id: b.id, type: b.type, afterHeat: b.afterHeat, minutes: b.minutes, time: b.time, minute: b.minute, day: b.day, title: store.breakTitle(b), head: store.breakHead(b), note: b.note || "" });
// Schedule view: the event list with breaks merged in at their place in the day.
function eventsWithBreaks() {
  const dayIx = new Map(); for (const h of DATA.heats) if (h.day && !dayIx.has(h.day)) dayIx.set(h.day, dayIx.size);
  const key = (e) => [e.day ? (dayIx.get(e.day) ?? 99) : 0, e.minute != null ? e.minute : 0];
  const all = (DATA.events || []).map((e, i) => ({ e, i })).concat((DATA.breaks || []).map((b, i) => ({ e: { title: breakPub(b).title, time: b.time, minute: b.minute, afterHeat: b.afterHeat, day: b.day, kind: "break", type: b.type, head: store.breakHead(b) }, i: 1e6 + i })));
  return all.sort((a, b) => { const x = key(a.e), y = key(b.e); return x[0] - y[0] || x[1] - y[1] || a.i - b.i; }).map((x) => x.e);
}
function publicData() {
  const breaks = (DATA.breaks || []).map(breakPub);
  return { comp: DATA.comp, heatMinutes: DATA.heatMinutes, schedule: DATA.schedule,
    events: eventsWithBreaks(), breaks, awards: breaks.filter((b) => b.type === "awards"),
    heats: DATA.heats.map((h) => ({ n: h.n, style: h.style, dance: h.dance, level: h.level, age: h.age, time: h.time, session: h.session, day: h.day, ...heatTag(h) })) };
}
let PUBLIC_DATA = publicData();
function normCode(c) {
  return String(c == null ? "" : c)
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u0027\u201C\u201D\u201E\u201F\u2033\u0022]/g, "")
    .replace(/[\s\-_.:·•\u00A0\u2000-\u200B\u202F\u205F\u3000\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "")
    .toUpperCase();
}
const codeIndex = () => new Map([...DATA.students.map((s) => [normCode(s.code), s]), ...(DATA.pros || []).filter((x) => x.code).map((x) => [normCode(x.code), x])]);
let BY_CODE = codeIndex();
let FL = FLOOR.build(DATA.heats); // split heats (Ballroom A/B items of one printed heat) are one floor heat
state.currentHeat = FL.start(Math.max(1, Math.min(DATA.heats.length || 1, state.currentHeat || 1))); // saved floor may sit on the 2nd ballroom item
function rebuild() {
  FL = FLOOR.build(DATA.heats);
  PUBLIC_DATA = publicData();
  BY_CODE = codeIndex();
  const max = DATA.heats.length;
  if (max >= 1 && state.currentHeat > max) state.currentHeat = max;
  if (state.currentHeat < 1) state.currentHeat = 1;
  if (state.awardsAfter != null && !awardAfter(state.awardsAfter)) state.awardsAfter = null;
  state.currentHeat = FL.start(state.currentHeat); // the floor always points at the first item of a split heat
}
function touchData() {
  rebuild();
  state.dataVersion = (state.dataVersion || 0) + 1;
  state.version++;
  state.updatedAt = Date.now();
  store.save(DATA);
  save(); broadcast();
}
// Live pace: median of recent single-step heat changes (ignores breaks > 8 min and taps < 15 s).
const DEFAULT_PACE = 105; // seconds per heat until we have real data
function pace() { const a = (state.intervals || []).slice(-8).sort((x, y) => x - y); return a.length >= 3 ? a[Math.floor(a.length / 2)] : DEFAULT_PACE; }
// Schedule status: compare when the current heat actually started (and the clock) with the printed schedule.
// DEMO=1 (example data) anchors the printed schedule to the moment staff set Heat 1, so the demo reads sensibly at any time of day.
const DEMO = process.env.DEMO === "1";
// Local tests only: SIM_CLOCK=ISO at startup; /api/control { simClock } can move it when set.
let simNow = process.env.SIM_CLOCK ? new Date(process.env.SIM_CLOCK) : null;
if (simNow && isNaN(simNow.getTime())) simNow = null;
function clockDate() { return simNow ? new Date(simNow.getTime()) : new Date(); }
function clockMin() { const d = clockDate(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
const nowMin = () => clockMin() + (DEMO ? (state.anchorShift || 0) : 0);
const DRIFT_CAP = 120; // minutes; also the "event is in session" window around the heat's scheduled clock time
function parseCompDate() {
  const s = DATA.comp && DATA.comp.date;
  if (!s) return null;
  const months = { january:0,february:1,march:2,april:3,may:4,june:5,july:6,august:7,september:8,october:9,november:10,december:11 };
  const named = String(s).match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})/i);
  if (named) return new Date(+named[3], months[named[1].toLowerCase()], +named[2]);
  const iso = String(s).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3]);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
function eventDateIsToday() {
  const ev = parseCompDate();
  return !!(ev && ymd(ev) === ymd(clockDate()));
}
// Apply drift only when the floor is actually running this event (right day, start close to the printed time).
// That way a Dec 4 evening schedule viewed on a later day, or a deploy restore far from the printed time, does not show a huge shift.
function driftApplies(scheduledMin, startedMin) {
  if (state.scheduleFrozen) return false;
  if (startedMin == null || scheduledMin == null || !Number.isFinite(Number(scheduledMin))) return false;
  if (parseCompDate() && !eventDateIsToday()) return false;
  if (Math.abs(startedMin - scheduledMin) > DRIFT_CAP) return false;
  return true;
}
// state.awardsAfter = the heat whose scheduled break is happening now (awards, lunch, dinner, break…). Name kept for saved state.
const awardAfter = (n) => (DATA.breaks || []).find((a) => a.afterHeat === n) || null;
const liveAwards = () => {
  const a = state.awardsAfter != null ? awardAfter(state.awardsAfter) : null;
  return a ? breakPub(a) : null;
};
function scheduleOffset() {
  if (state.scheduleFrozen || state.startedAtMin == null) return 0;
  let scheduled = null;
  if (state.awardsAfter != null) {
    const a = awardAfter(state.awardsAfter);
    if (!a) return 0;
    scheduled = a.minute;
  } else {
    const h = DATA.heats[state.currentHeat - 1];
    if (!h) return 0;
    scheduled = h.minute;
  }
  if (!driftApplies(scheduled, state.startedAtMin)) return 0;
  const off = Math.round(state.startedAtMin - scheduled);
  if (!Number.isFinite(off)) return 0;
  return Math.max(-DRIFT_CAP, Math.min(DRIFT_CAP, off));
}
function scheduleHint(off) {
  const o = off == null ? scheduleOffset() : off;
  if (!o || Math.abs(o) <= 2) return "";
  const a = Math.abs(Math.round(o));
  const t = a >= 60 ? Math.floor(a / 60) + " hr " + (a % 60) + " min" : a + " min";
  return o > 0 ? "running " + t + " late" : "running " + t + " early";
}
function minOfStamp(ts) {
  if (ts == null) return null;
  const d = new Date(ts);
  if (isNaN(d.getTime())) return null;
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}
function displayMin(scheduledMin, past, startedTs) {
  // Heat times always show the printed (heat list) time; the schedule pill alone says how far ahead/behind the floor is.
  if (scheduledMin == null || scheduledMin === "") return null;
  const m = Number(scheduledMin);
  if (!Number.isFinite(m)) return null;
  return m;
}
function pubTimes() {
  const cur = state.currentHeat, onAwards = state.awardsAfter != null;
  const times = {}, breakTimes = {};
  // Big comps: send adjusted times only for heats near the floor, and only when they differ from the printed time.
  // Clients fall back to the printed time (plus the schedule offset) for the rest, so this keeps each live message small.
  const big = DATA.heats.length > 300, lo = cur - 40, hi = cur + 250;
  for (const h of DATA.heats) {
    if (h.minute == null) continue;
    if (big && (h.n < lo || h.n > hi)) continue;
    const past = onAwards ? h.n <= state.awardsAfter : h.n < cur;
    const ts = state.heatStartedAt && state.heatStartedAt[String(FL.start(h.n))];
    const t = store.fmt(displayMin(h.minute, past, ts));
    if (big && t === h.time) continue;
    times[h.n] = t;
  }
  for (const b of DATA.breaks || []) {
    if (b.minute == null) continue;
    const upcoming = onAwards ? b.afterHeat > state.awardsAfter : b.afterHeat >= cur;
    const ts = state.breakStartedAt && state.breakStartedAt[String(b.afterHeat)];
    breakTimes[b.afterHeat] = store.fmt(displayMin(b.minute, !upcoming, ts));
  }
  return { times, breakTimes };
}
const pub = () => { const h = DATA.heats[state.currentHeat - 1] || {};
  const split = FL.split(state.currentHeat);
  const awards = liveAwards();
  const floor = awards ? { kind: "break", title: awards.head || awards.title || "Break", afterHeat: awards.afterHeat } : heatFloor(h);
  const deck = [heatFloor(DATA.heats[FL.end(state.currentHeat)])].filter(Boolean); // next heat only (a split heat counts once); empty on the last heat
  const off = scheduleOffset();
  const when = pubTimes();
  return { currentHeat: state.currentHeat, currentEnd: FL.end(state.currentHeat), groupIdx: FL.idx(state.currentHeat), total: DATA.heats.length, now: { dance: h.dance, style: h.style, level: h.level, day: h.day, ...heatTag(h, split) },
    floor, deck,
    marksVersion: state.marksVersion || 0, awards, scheduleOffsetMin: off, scheduleHint: scheduleHint(off), times: when.times, breakTimes: when.breakTimes, clockMin: Math.round(nowMin()), paceSec: Math.round(pace()), paceLive: (state.intervals || []).length >= 3, announcement: state.announcement, announcedAt: state.announcedAt, announcements: state.announcements || [], updatedAt: state.updatedAt, version: state.version, dataVersion: state.dataVersion || 1, viewers: clients.size }; };
// Simple brute-force guard for code lookups: max 20 bad codes per IP per 10 minutes.
const bad = new Map();
const ipOf = (req) => { const a = req.socket.remoteAddress || "?"; const f = req.headers["x-forwarded-for"]; return (f && /127\.0\.0\.1|::1/.test(a)) ? String(f).split(",")[0].trim() : a; };
const isStaff = (req, url) => String(req.headers["x-staff-pin"] || url.searchParams.get("pin") || "") === PIN;
function personByName(name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  return DATA.students.find((x) => x.name.trim().toLowerCase() === n) || (DATA.pros || []).find((x) => x.name.trim().toLowerCase() === n) || null;
}
function personNumber(name) {
  return NUMBERS.leadNumberForName(name, DATA);
}
function couplePub(e) {
  const lead = String((e && e.lead) || "").trim();
  const follow = String((e && e.follow) || "").trim();
  const number = personNumber(lead) || store.leaderNumber(e && e.number);
  return { lead, follow, ...(number ? { number } : {}), ...(e && e.scratched === true ? { scratched: true } : {}) };
}
// Display fields for comps whose printed heat names differ from the floor order: "Heat 146", Ballroom A/B, later rounds.
function heatTag(h, noRoom) {
  return { ...(h.label ? { label: h.label } : {}), ...(h.ballroom && !noRoom ? { ballroom: h.ballroom } : {}), ...(Array.isArray(h.later) && h.later.length ? { later: h.later } : {}), ...(h.recall ? { recall: true, of: h.of } : {}) };
}
// The heat on the floor / on deck. A split heat (Ballroom A + B) is one heat: no ballroom letter, all couples, plus rooms[] with each ballroom's couples.
function heatFloor(h) {
  if (!h) return null;
  if (!FL.split(h.n)) return { n: h.n, dance: h.dance, style: h.style, time: h.time, day: h.day, ...heatTag(h), couples: (h.entries || []).map(couplePub) };
  const items = FL.items(h.n).map((n) => DATA.heats[n - 1]).filter(Boolean);
  const rooms = items.map((x) => ({ n: x.n, ballroom: x.ballroom, couples: (x.entries || []).map(couplePub) }));
  return { n: h.n, end: FL.end(h.n), dance: h.dance, style: h.style, time: h.time, day: h.day, ...heatTag(h, true), couples: rooms.flatMap((r) => r.couples), rooms };
}


// ---- Comp Wall: shared message board for everyone at the comp (persisted in wall.json next to state.json) ----
const WALL_FILE = path.join(__dirname, "wall.json");
// Comp Wall photos: image files on disk (gitignored), referenced by photoUrl on the post.
const WALL_PHOTOS_DIR = process.env.WALL_PHOTOS_DIR ? path.resolve(process.env.WALL_PHOTOS_DIR) : path.join(__dirname, "wall-photos");
const WALL_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
const WALL_PHOTO_NAME = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
const WALL_PHOTO_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
function wallPhotoKind(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}
// Returns { buf, ext } or { error }.
function wallPhotoDecode(v) {
  if (typeof v !== "string") return { error: "Photo must be an image" };
  const m = v.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/\s]+={0,2})$/);
  if (!m) return { error: "Photo must be a JPEG, PNG, or WebP image" };
  const b64 = m[2].replace(/\s+/g, "");
  if (!b64 || b64.length % 4 !== 0) return { error: "Photo data is not valid" };
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) return { error: "Photo data is not valid" };
  if (buf.length > WALL_PHOTO_MAX_BYTES) return { error: "Photo is too large (max 2 MB)" };
  const ext = wallPhotoKind(buf);
  if (!ext) return { error: "Photo must be a JPEG, PNG, or WebP image" };
  return { buf, ext };
}
function wallPhotoDelete(post) {
  const u = post && typeof post.photoUrl === "string" ? post.photoUrl : "";
  const file = u.startsWith("/api/wall/photo/") ? u.slice("/api/wall/photo/".length) : "";
  if (!file || !WALL_PHOTO_NAME.test(file)) return;
  fs.unlink(path.join(WALL_PHOTOS_DIR, file), () => {});
}
const WALL_MAX_POSTS = 200, WALL_MAX_REPLIES = 200;
const WALL_EMOJIS = ["\u{1F44F}", "\u2764\uFE0F", "\u{1F525}"];
let WALL = { posts: [] };
try { const w = JSON.parse(fs.readFileSync(WALL_FILE, "utf8")); if (w && Array.isArray(w.posts)) WALL = { posts: w.posts }; } catch {}
let wallSaveT = null;
const saveWall = () => { if (wallSaveT) return; wallSaveT = setTimeout(() => { wallSaveT = null; fs.writeFile(WALL_FILE, JSON.stringify(WALL), () => {}); }, 50); };
const wallId = () => Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
const wstr = (v, max) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").trim().slice(0, max);
function wallSorted() {
  return WALL.posts.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.ts || 0) - (a.ts || 0));
}
function wallCap() {
  if (WALL.posts.length <= WALL_MAX_POSTS) return;
  // Never drop pinned posts to make room; drop the oldest unpinned ones first.
  const pinned = WALL.posts.filter((x) => x.pinned);
  const rest = wallSorted().filter((x) => !x.pinned).slice(0, Math.max(0, WALL_MAX_POSTS - pinned.length));
  const ids = new Set([...pinned, ...rest].map((x) => x.id));
  for (const x of WALL.posts) if (!ids.has(x.id)) wallPhotoDelete(x);
  WALL.posts = WALL.posts.filter((x) => ids.has(x.id));
}
function wallPinOk(req, url, b) {
  const got = String((b && b.pin) || req.headers["x-staff-pin"] || url.searchParams.get("pin") || "");
  return got.length > 0 && got === PIN;
}
function broadcastWall(kind, id) {
  const msg = `event: wall\ndata: ${JSON.stringify({ kind, id: id || null, at: Date.now() })}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch {} }
}

// ---- Direct messages: private 1-on-1 chats between people at the comp (persisted in dms.json next to state.json) ----
const DMS_FILE = path.join(__dirname, "dms.json");
const DM_MAX_TEXT = 1000, DM_MAX_MESSAGES = 20000;
let DMS = { messages: [] };
try { const d = JSON.parse(fs.readFileSync(DMS_FILE, "utf8")); if (d && Array.isArray(d.messages)) DMS = { messages: d.messages }; } catch {}
let dmSaveT = null;
const saveDms = () => { if (dmSaveT) return; dmSaveT = setTimeout(() => { dmSaveT = null; const tmp = DMS_FILE + ".tmp"; try { fs.writeFileSync(tmp, JSON.stringify(DMS)); fs.renameSync(tmp, DMS_FILE); } catch (e) { console.error("dms save failed", e && e.message); } }, 50); };
const dmKey = (name) => String(name == null ? "" : name).replace(/\s+/g, " ").trim().toLowerCase();
function dmPeople() {
  const out = new Map();
  const add = (name, role, studio, number) => {
    const k = dmKey(name);
    if (!k || out.has(k)) return;
    out.set(k, { name: String(name).replace(/\s+/g, " ").trim(), role: role || "", studio: studio || "", number: number || "" });
  };
  add("NWDC Organizers", "Organizer", "", "");
  for (const x of DATA.pros || []) add(x.name, "Staff", STUDIO.studioOf(x), NUMBERS.leadNumberOf(x) || "");
  for (const x of DATA.students || []) add(x.name, "Student", STUDIO.studioOf(x), NUMBERS.leadNumberOf(x) || "");
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}
function dmPerson(name, role, studio) {
  const k = dmKey(name);
  const known = dmPeople().find((x) => dmKey(x.name) === k);
  if (known) return known;
  return { name: String(name).replace(/\s+/g, " ").trim(), role: role || "", studio: studio || "", number: "" };
}
function dmConversations(meKey) {
  const conv = new Map();
  for (const m of DMS.messages) {
    if (m.fromKey !== meKey && m.toKey !== meKey) continue;
    const peerKey = m.fromKey === meKey ? m.toKey : m.fromKey;
    let c = conv.get(peerKey);
    if (!c) { c = { peerKey, last: m, unreadCount: 0, peerName: "", peerRole: "", peerStudio: "" }; conv.set(peerKey, c); }
    if ((m.createdAt || 0) >= (c.last.createdAt || 0)) c.last = m;
    if (m.toKey === meKey && !m.read) c.unreadCount++;
    if (m.fromKey === peerKey) { c.peerName = m.from; c.peerRole = m.fromRole || c.peerRole; c.peerStudio = m.fromStudio || c.peerStudio; }
    else { c.peerName = m.to; c.peerRole = m.toRole || c.peerRole; c.peerStudio = m.toStudio || c.peerStudio; }
  }
  const list = [...conv.values()].map((c) => {
    const p = dmPerson(c.peerName, c.peerRole, c.peerStudio);
    return { peer: p.name, peerRole: p.role || c.peerRole || "", peerStudio: p.studio || c.peerStudio || "", peerNumber: p.number || "", lastMessage: c.last.text, lastFrom: c.last.from, lastFromMe: c.last.fromKey === meKey, lastAt: c.last.createdAt, unreadCount: c.unreadCount };
  });
  list.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  return list;
}
const dmUnread = (meKey) => DMS.messages.filter((m) => m.toKey === meKey && !m.read).length;
function dmMarkRead(meKey, peerKey) {
  let n = 0;
  for (const m of DMS.messages) if (m.toKey === meKey && m.fromKey === peerKey && !m.read) { m.read = true; n++; }
  if (n) saveDms();
  return n;
}
function broadcastDm(m) {
  const msg = "event: dm_message\ndata: " + JSON.stringify({ id: m.id, from: m.from, to: m.to, text: m.text, createdAt: m.createdAt }) + "\n\n";
  for (const res of clients) { try { res.write(msg); } catch {} }
}
const dmPub = (m) => ({ id: m.id, from: m.from, to: m.to, text: m.text, createdAt: m.createdAt, read: !!m.read });

const clients = new Set();
setInterval(() => broadcast(), 30000); // keeps "minutes behind" fresh while a heat runs long
function broadcast() {
  const msg = `event: state\ndata: ${JSON.stringify(pub())}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(`: ping ${Date.now()}\n\n`); }, 15000);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".csv": "text/csv; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

function json(res, code, obj) {
  const text = JSON.stringify(obj), h = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  const ae = String((res.req && res.req.headers["accept-encoding"]) || "");
  if (text.length > 20000 && /\bgzip\b/.test(ae)) { // big comps: the heat program / full data is MBs of repetitive JSON; gzip keeps phones fast
    return zlib.gzip(text, { level: 6 }, (err, buf) => { if (err) { res.writeHead(code, h); return res.end(text); } res.writeHead(code, { ...h, "Content-Encoding": "gzip", "Vary": "Accept-Encoding" }); res.end(buf); });
  }
  res.writeHead(code, h); res.end(text);
}
function staffTokenOk(got) {
  const tok = STAFF_TOKEN;
  if (!tok || tok.length < 20) return false;
  const g = String(got || "");
  if (g.length !== tok.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(g), Buffer.from(tok)); } catch { return false; }
}
function staffLinkOk(req, url) {
  return staffTokenOk(req.headers["x-staff-token"] || url.searchParams.get("t") || "");
}
function emceeTokenOk(got) {
  const tok = EMCEE_TOKEN;
  if (!tok || tok.length < 20) return false;
  const g = String(got || "");
  if (g.length !== tok.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(g), Buffer.from(tok)); } catch { return false; }
}
function emceeLinkOk(req, url, body) {
  return emceeTokenOk((req && req.headers && req.headers["x-emcee-token"]) || (url && url.searchParams.get("t")) || (body && body.token) || "");
}
const ANN_MAX = 200;
function announceHead() {
  const last = (state.announcements || []).slice(-1)[0];
  state.announcement = last ? last.text : "";
  state.announcedAt = last ? last.at : null;
}
function addAnnouncement(raw) {
  const text = String(raw == null ? "" : raw).slice(0, ANN_MAX).trim();
  if (!text) return { error: "Announcement is empty" };
  const at = Date.now();
  state.announcements = [...(state.announcements || []), { id: at + "-" + Math.random().toString(36).slice(2, 6), text, at }].slice(-20);
  announceHead();
  return { ok: true };
}
function removeAnnouncement(id) {
  const want = String(id || "");
  if (!want) return { error: "Missing announcement" };
  const list = state.announcements || [];
  const next = list.filter((a) => a.id !== want);
  if (next.length === list.length) return { error: "Announcement not found" };
  state.announcements = next;
  announceHead();
  return { ok: true };
}
function clearAnnouncements() {
  state.announcements = [];
  announceHead();
  return { ok: true };
}
function editAnnouncement(id, raw) {
  const want = String(id || "");
  const text = String(raw == null ? "" : raw).slice(0, ANN_MAX).trim();
  if (!want) return { error: "Missing announcement" };
  if (!text) return { error: "Announcement is empty" };
  const list = state.announcements || [];
  let found = false;
  state.announcements = list.map((a) => { if (a.id !== want) return a; found = true; return { id: a.id, text, at: a.at }; });
  if (!found) return { error: "Announcement not found" };
  announceHead();
  return { ok: true };
}
function commitAnnouncement() {
  state.version++;
  save();
  broadcast();
}
// Advance or go back one step, including a scheduled break after the current heat. Used by admin /api/control and the emcee page.
// Next/Prev move by whole heat: a split heat (Ballroom A + B items) is one step. See floor.js.
function stepFloor(action) {
  if (action !== "next" && action !== "prev") return false;
  const r = FLOOR.step(FL, { currentHeat: state.currentHeat, awardsAfter: state.awardsAfter }, action, awardAfter);
  state.currentHeat = r.currentHeat; state.awardsAfter = r.awardsAfter;
  return true;
}
function commitFloorChange(before, beforeAt, beforeAwards, opts) {
  opts = opts || {};
  if (state.currentHeat === FL.end(before) + 1 && !beforeAwards && beforeAt) { const sec = (Date.now() - beforeAt) / 1000; if (sec >= 15 && sec <= 480) { state.intervals = [...(state.intervals || []), sec].slice(-20); } }
  if (state.currentHeat !== before || state.awardsAfter !== beforeAwards) {
    state.updatedAt = Date.now();
    const ch = DATA.heats[state.currentHeat - 1], ph = DATA.heats[state.currentHeat - 2];
    if (DEMO && state.awardsAfter == null && (state.currentHeat === 1 || (ch && ch.day && ph && ph.day !== ch.day))) state.anchorShift = ch.minute - clockMin(); // demo: anchor at Heat 1 or the first heat of each day
    if (state.currentHeat < before) {
      // Jump or Prev backwards: fall back to the printed schedule until the floor moves forward again.
      state.scheduleFrozen = true;
    } else {
      state.scheduleFrozen = false;
      state.startedAtMin = nowMin();
      state.startedHeat = state.currentHeat;
      state.heatStartedAt = state.heatStartedAt || {};
      if (state.awardsAfter == null) state.heatStartedAt[String(state.currentHeat)] = clockDate().getTime();
      else {
        state.breakStartedAt = state.breakStartedAt || {};
        state.breakStartedAt[String(state.awardsAfter)] = clockDate().getTime();
      }
    }
  } else if (opts.heatRetap && state.awardsAfter == null) {
    // Jump to the heat already on the floor (typical for Heat 1 at the start): stamp its actual start.
    state.scheduleFrozen = false;
    state.updatedAt = Date.now();
    state.startedAtMin = nowMin();
    state.startedHeat = state.currentHeat;
    state.heatStartedAt = state.heatStartedAt || {};
    state.heatStartedAt[String(state.currentHeat)] = clockDate().getTime();
  }
  state.version++;
  save(); broadcast();
}
function sendPub(res, name) {
  fs.readFile(path.join(PUB, name), (err, buf) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(buf);
  });
}

function body(req, limit) { return new Promise((ok) => { let b = "", bytes = 0, tooBig = false; const lim = limit || 5e6; req.on("data", (c) => { bytes += c.length; if (bytes > lim) { tooBig = true; b = ""; return; } if (!tooBig) b += c; }); req.on("end", () => { if (tooBig) return ok({ __tooBig: true }); try { ok(JSON.parse(b || "{}")); } catch { ok({}); } }); }); }

// Competitor payload for a dancer (used by code login and staff name login). Never includes codes.
const ALSO_SEE = {}; // optional per-comp "also sees" lists (lowercase name -> [names]); none for this comp
function nameOf(id) { const p = DATA.students.find((x) => x.id === id) || (DATA.pros || []).find((x) => x.id === id); return (p && p.name) || ""; }
function idsForName(name) {
  const n = String(name || "").trim().toLowerCase();
  const rec = DATA.students.find((x) => x.name.trim().toLowerCase() === n) || (DATA.pros || []).find((x) => x.name.trim().toLowerCase() === n);
  return { name: (rec && rec.name) || name, sIds: new Set(DATA.students.filter((x) => x.name.trim().toLowerCase() === n).map((x) => x.id)), pIds: new Set((DATA.pros || []).filter((x) => x.name.trim().toLowerCase() === n).map((x) => x.id)) };
}
// An entry belongs to a person by studentId / proId, or through e.fads (every roster person in the couple; lets two roster people in one couple both find it).
const inIds = (e, sSet, pSet) => sSet.has(e.studentId) || pSet.has(e.proId) || (Array.isArray(e.fads) && e.fads.some((id) => sSet.has(id) || pSet.has(id)));
function partnersOf(ents, whoName, whoS, whoP) {
  const meLow = String(whoName || "").trim().toLowerCase();
  const out = [], seen = new Set();
  for (const e of ents) {
    const lead = String(e.lead || "").trim(), follow = String(e.follow || "").trim();
    let partner = "";
    if (lead || follow) {
      if (lead.toLowerCase() === meLow) partner = follow;
      else if (follow.toLowerCase() === meLow) partner = lead;
    }
    if (!partner && lead && follow && lead.toLowerCase() !== meLow && follow.toLowerCase() !== meLow) {
      // Credited teacher (not dancing in this entry): show both dancers as the "partners".
      for (const nm of [lead, follow]) { const k = nm.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(nm); } }
      continue;
    }
    if (!partner) partner = whoS.has(e.studentId) ? nameOf(e.proId) : whoP.has(e.proId) ? nameOf(e.studentId) : (lead || follow);
    const key = partner.trim().toLowerCase();
    if (partner && key && key !== meLow && !seen.has(key)) { seen.add(key); out.push(partner.trim()); }
  }
  return out;
}
function mePayload(s) {
  if (!s) return null;
  const low = String(s.name || "").trim().toLowerCase();
  const sIds = new Set(DATA.students.filter((x) => x.name.trim().toLowerCase() === low).map((x) => x.id));
  const pIds = new Set((DATA.pros || []).filter((x) => x.name.trim().toLowerCase() === low).map((x) => x.id));
  const also = (ALSO_SEE[low] || []).map(idsForName).filter((a) => a.sIds.size || a.pIds.size);
  const heatPub = (h, ents, whoName, whoS, whoP, forShort) => {
    const e = ents[0];
    const st = DATA.students.find((x) => x.id === e.studentId);
    const leadName = String((ents.find((x) => x.lead) || e).lead || "").trim();
    const leadNumber = personNumber(leadName) || store.leaderNumber(e.number);
    const iAmLead = !!(leadName && leadName.toLowerCase() === String(whoName || "").trim().toLowerCase());
    const cur = state.currentHeat, onAwards = state.awardsAfter != null;
    const past = onAwards ? h.n <= state.awardsAfter : h.n < cur;
    const ts = state.heatStartedAt && state.heatStartedAt[String(FL.start(h.n))];
    const time = h.minute != null ? store.fmt(displayMin(h.minute, past, ts)) : h.time;
    // Viewer is in the couple (dances in this entry) vs only credited as the teacher: decides whether the page writes "w/".
    const who = String(whoName || "").trim().toLowerCase();
    const viewerDances = ents.some((x) => inIds(x, whoS, whoP) && [x.lead, x.follow].some((nm) => String(nm || "").trim().toLowerCase() === who));
    return { n: h.n, gi: FL.idx(h.n), dance: h.dance, style: h.style, level: e.level || (st && st.level) || "", time, day: h.day, ...heatTag(h), partners: partnersOf(ents, whoName, whoS, whoP), ...(viewerDances ? {} : { notDancing: true }), couples: (h.entries || []).map(couplePub), ...(leadNumber ? { leadNumber } : {}), iAmLead, ...(ents.every((x) => x.scratched === true) ? { scratched: true } : {}), ...(forShort ? { forShort } : {}), ...(ents.some((x) => x.maybe) ? { maybe: true } : {}) };
  };
  const roster = STUDIO.rosterOf(DATA);
  const credited = (e) => STUDIO.entryCreditedTo(e, s.name, DATA, roster);
  const heats = DATA.heats.filter((h) => h.entries.some((e) => inIds(e, sIds, pIds) || credited(e) || also.some((a) => inIds(e, a.sIds, a.pIds)))).map((h) => {
    const own = h.entries.filter((x) => inIds(x, sIds, pIds) || credited(x));
    if (own.length) return heatPub(h, own, s.name, sIds, pIds);
    for (const a of also) {
      const ents = h.entries.filter((x) => inIds(x, a.sIds, a.pIds));
      if (ents.length) return heatPub(h, ents, a.name, a.sIds, a.pIds, String(a.name).trim().split(/\s+/)[0]);
    }
    return null;
  }).filter(Boolean);
  // Later rounds (recall spots) of the viewer's own heats: a gray "if called back" line, never a next heat. Shifted by the schedule offset like other times.
  const recalls = DATA.heats.filter((x) => x.recall);
  if (recalls.length) {
    const cur = state.currentHeat, onAw = state.awardsAfter != null;
    for (const h of heats) {
      const rs = recalls.filter((x) => x.of === h.n && (onAw ? x.n > state.awardsAfter : x.n >= cur));
      if (rs.length) h.recalls = rs.map((x) => ({ n: x.n, label: x.label, day: x.day, time: x.minute != null ? store.fmt(displayMin(x.minute, false, null)) : x.time }));
    }
  }
  return { name: s.name, heats, total: DATA.heats.length };
}
function staffList() {
  return STAFF.staffList(DATA);
}
function findStaff(id, name) {
  return STAFF.findStaff(DATA, id, name);
}

// ---- "You're up soon" push alerts ----
// Rule (alerts.js): a dancer's first heat, or a heat more than 60 min after their previous heat, is announced ~60 min before its
// drift-adjusted time. Only on the event date (same guard as drift). At most one alert per heat per device.
const personById = (id) => DATA.students.find((x) => x.id === id) || (DATA.pros || []).find((x) => x.id === id) || null;
function alertPlanFor(s) {
  const me = mePayload(s);
  if (!me) return [];
  return A.alertHeats(me.heats.filter((h) => !h.scratched).map((h) => { const r = heatN(h.n); return { n: h.n, minute: r && r.minute, day: r && r.day, maybe: !!h.maybe }; }));
}
let alertTicking = false;
async function alertTick() {
  if (!PUSH.enabled) return { sent: 0, skipped: "push off" };
  if (!eventDateIsToday()) return { sent: 0, skipped: "not event day" };
  if (alertTicking) return { sent: 0, skipped: "busy" };
  alertTicking = true;
  try {
    const onAw = state.awardsAfter != null;
    // Heats up to and including this one are done or on the floor. Before any heat has been started, nothing is on the floor yet
    // (currentHeat defaults to 1), so Heat 1's dancers still get their alert.
    const floorN = state.startedAtMin == null ? 0 : onAw ? state.awardsAfter : FL.end(state.currentHeat);
    const ch = DATA.heats[state.currentHeat - 1], floorDay = ch && ch.day;
    const now = nowMin(), off = scheduleOffset();
    const plans = new Map(), jobs = [];
    for (const sub of PUSH.all()) {
      const person = personById(sub.id);
      if (!person) continue;
      if (!plans.has(person.id)) plans.set(person.id, alertPlanFor(person));
      for (const a of plans.get(person.id)) {
        if (a.n <= floorN || sub.sent[a.n] || (sub.tries[a.n] || 0) >= 3) continue;
        const h = heatN(a.n);
        if (!h || h.minute == null || (h.day && floorDay && h.day !== floorDay)) continue;
        const adj = h.minute + off;
        if (now < adj - A.LEAD_MIN || now > adj + A.STALE_MIN) continue; // not due yet / too late to be useful
        const time = store.fmt(displayMin(h.minute, false, null));
        jobs.push({ sub, n: a.n, payload: { title: "Heat alert", body: A.alertText(a.n, h.dance, time), tag: "heat-" + a.n, url: sub.url || "/competitor" } });
        sub.sent[a.n] = Date.now(); // mark first so a slow send can't double up; undone below if the push service fails
      }
    }
    let sent = 0;
    for (let i = 0; i < jobs.length; i += 10) {
      await Promise.all(jobs.slice(i, i + 10).map(async (j) => {
        try { await PUSH.send(j.sub, j.payload); sent++; }
        catch (e) {
          const sc = e && e.statusCode;
          if (sc === 404 || sc === 410) PUSH.remove(j.sub.endpoint);
          else { delete j.sub.sent[j.n]; j.sub.tries[j.n] = (j.sub.tries[j.n] || 0) + 1; }
        }
      }));
    }
    if (jobs.length) PUSH.save();
    return { sent, due: jobs.length };
  } finally { alertTicking = false; }
}
function alertPlanAll() {
  const seen = new Set(), out = [];
  for (const [kind, list] of [["student", DATA.students], ["staff", DATA.pros || []]]) {
    for (const s of list) {
      const key = String(s.name || "").trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const heats = alertPlanFor(s).map((a) => { const h = heatN(a.n); return { n: a.n, time: h && h.time, dance: h && h.dance, first: a.first }; });
      const mine = mePayload(s);
      out.push({ name: s.name, kind, heatCount: mine ? mine.heats.filter((h) => !h.scratched).length : 0, alerts: heats });
    }
  }
  return out.filter((x) => x.heatCount > 0);
}

function studioPayload() {
  const students = (DATA.students || []).map((s) => ({ id: s.id, name: s.name, studio: STUDIO.studioOf(s) }));
  const byStu = new Map(students.map((s) => [s.id, s]));
  const built = STUDIO.buildStudioHeats(DATA, byStu);
  const heats = built.heats.map((h) => ({
    ...h,
    couples: h.couples.map((c) => {
      const number = personNumber(c.lead) || store.leaderNumber(c.entryNumber);
      return { lead: c.lead, follow: c.follow, ...(c.level ? { level: c.level } : {}), studentId: c.studentId, ...(c.studentIds ? { studentIds: c.studentIds } : {}), studentName: c.studentName, studio: c.studio, ...(c.studios ? { studios: c.studios } : {}), ...(number ? { number } : {}), ...(c.scratched ? { scratched: true } : {}) };
    }),
  }));
  return { defaultStudio: STUDIO.DEFAULT_STUDIO, studios: STUDIO.uniqueStudios(students), knownStudios: STUDIO.OREGON_STUDIOS, students, sessions: built.sessions, heats };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/api/data") return json(res, 200, isStaff(req, url) ? { ...DATA, heats: DATA.heats.map((h) => ({ ...h, jr: judging.roundOf(h), evWarn: eventWarnings(h) })), breaks: (DATA.breaks || []).map((b) => ({ ...b, title: store.breakTitle(b), head: store.breakHead(b), icon: store.breakIcon(b), name: store.breakLabel(b) })) } : PUBLIC_DATA); // full list + codes only with staff PIN
  if (p === "/api/state" && req.method === "GET") return json(res, 200, pub());
  if (p === "/api/me") {
    const ip = ipOf(req), b = bad.get(ip);
    if (b && b.n >= 20 && Date.now() - b.t < 600000) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
    const s = BY_CODE.get(normCode(url.searchParams.get("code")));
    if (!s) { const e = b && Date.now() - b.t < 600000 ? b : { n: 0, t: Date.now() }; e.n++; bad.set(ip, e); return json(res, 404, { error: "Code not found" }); }
    return json(res, 200, mePayload(s));
  }
  if (p === "/api/staff" && req.method === "GET") {
    if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
    return json(res, 200, { staff: staffList() }); // names and ids only — never codes
  }
  if (p === "/api/staff/me") {
    if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
    const s = findStaff(url.searchParams.get("id"), url.searchParams.get("name"));
    if (!s) return json(res, 404, { error: "Staff not found" });
    return json(res, 200, mePayload(s));
  }
  if (p === "/api/staff/studio") {
    if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
    return json(res, 200, studioPayload());
  }
  if (p === "/api/push/key" && req.method === "GET") return json(res, 200, { enabled: PUSH.enabled, key: PUSH.publicKey });
  if (p === "/api/push/subscribe" && req.method === "POST") {
    if (!PUSH.enabled) return json(res, 503, { error: "Alerts are not set up" });
    const b = await body(req);
    const sub = b.subscription || {};
    const k = sub.keys || {};
    if (typeof sub.endpoint !== "string" || !/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 2048 || typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) return json(res, 400, { error: "Bad subscription" });
    let person = null, kind = "student", url2 = "/competitor";
    if (b.staff) {
      if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
      person = findStaff(b.staffId, "");
      kind = "staff"; url2 = "/staff/" + STAFF_TOKEN; // never trust a client-supplied URL
    } else {
      const ip = ipOf(req), bd = bad.get(ip);
      if (bd && bd.n >= 20 && Date.now() - bd.t < 600000) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
      person = BY_CODE.get(normCode(b.code));
      if (!person) { const e = bd && Date.now() - bd.t < 600000 ? bd : { n: 0, t: Date.now() }; e.n++; bad.set(ip, e); return json(res, 404, { error: "Code not found" }); }
    }
    if (!person) return json(res, 404, { error: "Not found" });
    const ok = PUSH.add({ endpoint: sub.endpoint, keys: { p256dh: k.p256dh, auth: k.auth }, kind, id: person.id, name: person.name, url: url2 });
    return json(res, ok ? 200 : 503, ok ? { ok: true } : { error: "Too many devices" });
  }
  if (p === "/api/push/unsubscribe" && req.method === "POST") {
    if (!PUSH.enabled) return json(res, 503, { error: "Alerts are not set up" });
    const b = await body(req);
    const endpoint = b.subscription && b.subscription.endpoint;
    if (typeof endpoint !== "string" || !/^https:\/\//.test(endpoint) || endpoint.length > 2048) return json(res, 400, { error: "Bad subscription" });
    let person = null;
    if (b.staff) {
      if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
      person = findStaff(b.staffId, "");
    } else {
      const ip = ipOf(req), bd = bad.get(ip);
      if (bd && bd.n >= 20 && Date.now() - bd.t < 600000) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
      person = BY_CODE.get(normCode(b.code));
      if (!person) { const e = bd && Date.now() - bd.t < 600000 ? bd : { n: 0, t: Date.now() }; e.n++; bad.set(ip, e); return json(res, 404, { error: "Code not found" }); }
    }
    if (!person) return json(res, 404, { error: "Not found" });
    PUSH.remove(endpoint);
    return json(res, 200, { ok: true });
  }
  if (p === "/api/push/plan" && req.method === "GET") { // who would be alerted for which heats (names only; PIN)
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    return json(res, 200, { enabled: PUSH.enabled, subscribers: PUSH.count(), eventDate: DATA.comp && DATA.comp.date, people: alertPlanAll() });
  }
  if (p === "/api/push/tick" && req.method === "POST") { // run the scheduler check now (PIN)
    const b = await body(req);
    if (String(b.pin) !== PIN) return json(res, 401, { error: "Wrong PIN" });
    return json(res, 200, await alertTick());
  }
  if (p === "/staff-manifest.webmanifest") { // home-screen app that opens the private staff link (token only in this authenticated response)
    if (!staffLinkOk(req, url)) return json(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ name: "Staff", short_name: "Staff", start_url: "/staff/" + STAFF_TOKEN, scope: "/", display: "standalone", background_color: "#ffffff", theme_color: "#ffffff", icons: [{ src: "/icon-staff-v3-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-staff-v3-512.png", sizes: "512x512", type: "image/png" }] }));
  }
  if (p === "/emcee-manifest.webmanifest") { // home-screen app that opens the private emcee link (token only in this authenticated response)
    if (!emceeLinkOk(req, url)) return json(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ name: "Emcee", short_name: "Emcee", start_url: "/emcee/" + EMCEE_TOKEN, scope: "/", display: "standalone", background_color: "#ffffff", theme_color: "#ffffff", icons: [{ src: "/icon-emcee-v2-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-emcee-v2-512.png", sizes: "512x512", type: "image/png" }] }));
  }
  if (p === "/api/stream") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(`retry: 2000\n\n`);
    clients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(pub())}\n\n`);
    broadcast(); // viewer count changed
    req.on("close", () => { clients.delete(res); broadcast(); });
    return;
  }
  if (p === "/api/control" && req.method === "POST") {
    const b = await body(req);
    if (String(b.pin) !== PIN) return json(res, 401, { error: "Wrong PIN" });
    const max = DATA.heats.length;
    if (b.action === "check") return json(res, 200, { ok: true });
    if (typeof b.simClock === "string" && simNow) {
      const d = new Date(b.simClock);
      if (!isNaN(d.getTime())) simNow = d;
    }
    const before = state.currentHeat, beforeAt = state.updatedAt, beforeAwards = state.awardsAfter;
    if (b.action === "next" || b.action === "prev") stepFloor(b.action);
    else if (b.breakAfter != null) { // start a scheduled break from the Admin list
      const n = parseInt(b.breakAfter, 10); if (!awardAfter(n)) return json(res, 400, { error: "No break after that heat" });
      state.currentHeat = FL.start(n); state.awardsAfter = n;
    } else if (b.heat != null) { const h = parseInt(b.heat, 10); if (!(h >= 1 && h <= max)) return json(res, 400, { error: "Heat out of range" }); state.currentHeat = FL.start(h); state.awardsAfter = null; }
    if (typeof b.announcement === "string") {
      const t = b.announcement.slice(0, 200).trim();
      state.announcements = state.announcements || [];
      if (t) { const at = Date.now(); state.announcements = [...state.announcements, { id: at + "-" + Math.random().toString(36).slice(2, 6), text: t, at }].slice(-20); }
      else state.announcements = [];
    }
    if (typeof b.removeAnnouncement === "string") state.announcements = (state.announcements || []).filter((a) => a.id !== b.removeAnnouncement);
    if (typeof b.announcement === "string" || typeof b.removeAnnouncement === "string") {
      const last = (state.announcements || []).slice(-1)[0];
      state.announcement = last ? last.text : ""; state.announcedAt = last ? last.at : null;
    }
    commitFloorChange(before, beforeAt, beforeAwards, { heatRetap: b.heat != null });
    return json(res, 200, { ok: true, state: pub() });
  }
  // Emcee read: all heats with couple names (no login codes). Token-gated like POST /api/emcee.
  if (p === "/api/emcee" && req.method === "GET") {
    if (!emceeLinkOk(req, url)) return json(res, 401, { error: "Not found" });
    return json(res, 200, {
      comp: DATA.comp,
      // Heats CompMngr prints as "<dance> +N" combine several divisions: each couple also carries its own division name (`div`) so the emcee page can group them.
      heats: DATA.heats.map((h) => { const plus = /\+\d+\s*$/.test(String(h.dance || "")); return { n: h.n, dance: h.dance, style: h.style, time: h.time, day: h.day, level: h.level, ...heatTag(h), couples: (h.entries || []).map((e) => ({ ...couplePub(e), ...(e && e.level ? { lvl: String(e.level) } : {}), ...(plus && e && e.level ? { div: String(e.level) } : {}) })) }; }),
      breaks: (DATA.breaks || []).map(breakPub)
    });
  }
  // Emcee: next/prev, jump, or announcements. No scratches, add-ins, or setup. 1s debounce.
  if (p === "/api/emcee" && req.method === "POST") {
    const b = await body(req);
    if (!emceeLinkOk(req, url, b)) return json(res, 401, { error: "Not found" });
    const step = b.action === "next" || b.action === "prev";
    const jump = b.action === "jump";
    const ann = b.action === "announce" || b.action === "removeAnnouncement" || b.action === "clearAnnouncements" || b.action === "editAnnouncement";
    if (!step && !jump && !ann) return json(res, 403, { error: "Emcee can only go next, back, jump, or post announcements" });
    if (ann) {
      if (Date.now() < emceeAnnBusyUntil) return json(res, 429, { error: "Wait a moment", state: pub() });
      let result;
      if (b.action === "announce") result = addAnnouncement(b.text != null ? b.text : b.announcement);
      else if (b.action === "removeAnnouncement") result = removeAnnouncement(b.id != null ? b.id : b.removeAnnouncement);
      else if (b.action === "clearAnnouncements") result = clearAnnouncements();
      else result = editAnnouncement(b.id, b.text != null ? b.text : b.announcement);
      if (result.error) return json(res, 400, { error: result.error, state: pub() });
      emceeAnnBusyUntil = Date.now() + 1000;
      commitAnnouncement();
      return json(res, 200, { ok: true, state: pub() });
    }
    if (jump) {
      const max = DATA.heats.length;
      let toHeat = null, toBreak = null;
      if (b.breakAfter != null) {
        toBreak = parseInt(b.breakAfter, 10);
        if (!awardAfter(toBreak)) return json(res, 400, { error: "No break after that heat" });
      } else {
        toHeat = parseInt(b.heat, 10);
        if (!(toHeat >= 1 && toHeat <= max)) return json(res, 400, { error: "Heat out of range" });
      }
      if (Date.now() < emceeBusyUntil) return json(res, 429, { error: "Wait a moment", state: pub() });
      emceeBusyUntil = Date.now() + 1000;
      const before = state.currentHeat, beforeAt = state.updatedAt, beforeAwards = state.awardsAfter;
      if (toBreak != null) { state.currentHeat = FL.start(toBreak); state.awardsAfter = toBreak; }
      else { state.currentHeat = FL.start(toHeat); state.awardsAfter = null; }
      commitFloorChange(before, beforeAt, beforeAwards, { heatRetap: toHeat != null });
      return json(res, 200, { ok: true, state: pub() });
    }
    if (Date.now() < emceeBusyUntil) return json(res, 429, { error: "Wait a moment", state: pub() });
    emceeBusyUntil = Date.now() + 1000;
    const before = state.currentHeat, beforeAt = state.updatedAt, beforeAwards = state.awardsAfter;
    stepFloor(b.action); // action is only next/prev; a sneaked heat/breakAfter is ignored
    commitFloorChange(before, beforeAt, beforeAwards);
    return json(res, 200, { ok: true, state: pub() });
  }
  if (p === "/api/admin" && req.method === "POST") {
    const b = await body(req);
    if (String(b.pin) !== PIN) return json(res, 401, { error: "Wrong PIN" });
    try {
      const result = store.apply(DATA, b);
      if (b.action === "preview-import" || b.action === "export") return json(res, 200, result);
      touchData();
      return json(res, 200, result);
    } catch (e) { return json(res, 400, { error: e.message || "Request failed" }); }
  }
  // ---- Judges ----
  if (p === "/api/judge/heat" && req.method === "GET") {
    const ip = ipOf(req), b = bad.get(ip);
    if (b && b.n >= 20 && Date.now() - b.t < 600000) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
    const j = judgeByCode(judgeCred(url));
    if (!j) { const e = b && Date.now() - b.t < 600000 ? b : { n: 0, t: Date.now() }; e.n++; bad.set(ip, e); return json(res, 404, { error: "No judge by that name" }); }
    const h = heatN(url.searchParams.get("n") || state.currentHeat) || heatN(state.currentHeat) || DATA.heats[0];
    if (!h) return json(res, 404, { error: "No heats" });
    return json(res, 200, { judge: { id: j.id, name: j.name }, comp: DATA.comp && DATA.comp.name, heat: judgeHeat(j, h) });
  }
  if (p === "/api/judge/submit" && req.method === "POST") {
    const b = await body(req);
    const j = judgeByCode(judgeCred(null, b)); if (!j) return json(res, 404, { error: "No judge by that name" });
    const h = heatN(b.n); if (!h) return json(res, 404, { error: "Heat not found" });
    if (b.key && b.key !== judging.roundKey(h)) return json(res, 409, { error: "This heat's round changed. Refresh and mark again." });
    const key = judging.roundKey(h);
    const rec = MARKS[key] = MARKS[key] || { n: h.n, round: judging.roundOf(h), judges: {} };
    const cur = rec.judges[j.id];
    if (cur && cur.submitted) return json(res, 409, { error: "Already submitted. Ask staff to unlock." });
    let cats; try { cats = cleanMarks(h, b.cats, true); } catch (e) { return json(res, 400, { error: e.message }); }
    rec.judges[j.id] = { submitted: true, at: Date.now(), cats: migrateCats(h, cats) };
    saveMarks(); state.version++; broadcast();
    runAutofill(h);
    return json(res, 200, { ok: true, heat: judgeHeat(j, h) });
  }
  // Judges' phones keep their submitted marks and re-send them after a reconnect; fills only records the server lost.
  if (p === "/api/judge/sync" && req.method === "POST") {
    const b = await body(req);
    const j = judgeByCode(judgeCred(null, b)); if (!j) return json(res, 404, { error: "No judge by that name" });
    let restored = 0;
    for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 5000)) {
      const h = heatN(it.n); if (!h || it.key !== judging.roundKey(h)) continue;
      const rec = MARKS[it.key] = MARKS[it.key] || { n: h.n, round: judging.roundOf(h), judges: {} };
      if (rec.judges[j.id]) continue;
      try { rec.judges[j.id] = { submitted: true, at: Number(it.at) || Date.now(), cats: cleanMarks(h, it.cats, true), restored: true }; restored++; } catch {}
    }
    if (restored) { saveMarks(); state.version++; broadcast(); runAutofill(null); }
    return json(res, 200, { ok: true, restored });
  }
  // ---- Results (staff) ----
  if (p === "/api/results" && req.method === "GET") {
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    const h = heatN(url.searchParams.get("n") || state.currentHeat); if (!h) return json(res, 404, { error: "Heat not found" });
    return json(res, 200, { ...judging.heatResult(DATA, h, marksOf(h)), autofill: autofill.statusFor(afCtx(), h) });
  }
  if (p === "/api/results/summary" && req.method === "GET") {
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    const J = (DATA.judges || []).length, rows = [];
    for (const [key, rec] of Object.entries(MARKS)) {
      const h = heatN(rec.n);
      const sub = Object.values(rec.judges || {}).filter((x) => x.submitted).length;
      rows.push({ key, n: rec.n, heatLabel: h ? h.label || "" : "", round: rec.round, dance: h ? h.dance : "", submitted: sub, of: J, current: !!h && judging.roundKey(h) === key });
    }
    rows.sort((a, b) => a.n - b.n);
    // Heats that need the chairman's attention: judged heats (and semifinals set up in Setup) with problems.
    // "Waiting on judges" only counts once the floor has moved past the heat.
    const seen = new Set(), attention = [];
    const cand = Object.values(MARKS).map((rec) => heatN(rec.n)).concat(DATA.heats.filter((h) => h.round && h.round.type === "semi"));
    for (const h of cand) {
      if (!h || seen.has(h.n)) continue; seen.add(h.n);
      const r = judging.heatResult(DATA, h, marksOf(h));
      const ps = r.problems.filter((p) => p.type !== "waiting" || h.n < state.currentHeat);
      if (ps.length) attention.push({ n: h.n, heatLabel: h.label || "", count: ps.length, first: ps[0].text });
    }
    attention.sort((a, b) => a.n - b.n);
    return json(res, 200, { judges: (DATA.judges || []).map((j) => ({ id: j.id, name: j.name })), heats: rows, attention, ties: autofill.allTies(afCtx()) });
  }
  if (p === "/api/results/overall" && req.method === "GET") { // championships / scholarships: most 1sts, then 2nds…
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    return json(res, 200, { heats: multiHeats(), events: overall() });
  }
  if (p === "/api/multis/suggest" && req.method === "GET") {
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    return json(res, 200, { suggestions: judging.suggestMultis(DATA) });
  }
  if (p === "/api/results/action" && req.method === "POST") {
    const b = await body(req);
    if (String(b.pin) !== PIN) return json(res, 401, { error: "Wrong PIN" });
    if (b.action === "unlock") {
      const rec = MARKS[b.key], m = rec && rec.judges && rec.judges[b.judgeId];
      if (!m) return json(res, 404, { error: "No marks to unlock" });
      m.submitted = false; m.unlockedAt = Date.now();
    } else if (b.action === "restore") { // merge a downloaded backup: fills records the server doesn't have
      const src = b.marks && b.marks.marks ? b.marks.marks : b.marks;
      if (!src || typeof src !== "object") return json(res, 400, { error: "Not a marks backup" });
      let n = 0;
      for (const [key, rec] of Object.entries(src)) {
        if (!rec || typeof rec !== "object" || !rec.judges) continue;
        const dst = MARKS[key] = MARKS[key] || { n: rec.n, round: rec.round, judges: {} };
        for (const [jid, m] of Object.entries(rec.judges)) if (!dst.judges[jid] && m && m.cats) { dst.judges[jid] = m; n++; }
      }
      saveMarks(); state.version++; broadcast(); runAutofill(null);
      return json(res, 200, { ok: true, restored: n });
    } else return json(res, 400, { error: "Unknown action" });
    saveMarks(); state.version++; broadcast();
    if (b.action === "unlock") { const rec = MARKS[b.key]; const hh = rec && heatN(rec.n); if (hh) runAutofill(hh); }
    else runAutofill(null);
    return json(res, 200, { ok: true });
  }
  if (p === "/api/results/resolve-tie" && req.method === "POST") { // scrutineer resolves a tie at the recall cutoff
    const b = await body(req);
    if (String(b.pin) !== PIN) return json(res, 401, { error: "Wrong PIN" });
    const h = heatN(b.n); if (!h) return json(res, 404, { error: "Heat not found" });
    try {
      const t = autofill.resolveTie(afCtx(), h, String(b.cat || ""), String(b.mode || ""));
      touchData();
      return json(res, 200, { ok: true, next: { n: t.n, label: t.label || "", couples: (t.entries || []).length } });
    } catch (e) { return json(res, 400, { error: e.message || "Could not resolve" }); }
  }
  if (p === "/api/results/export" && req.method === "GET") {
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    if (url.searchParams.get("format") === "csv") {
      const q = (v) => { const t = String(v == null ? "" : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
      const jn = new Map((DATA.judges || []).map((j) => [j.id, j.name]));
      const lines = [["type", "heat", "heat_label", "dance", "round", "category", "judge", "couple", "mark", "result", "submitted_at"].join(",")];
      for (const [key, rec0] of Object.entries(MARKS).sort((a, b) => a[1].n - b[1].n)) {
        const h = heatN(rec0.n);
        const rec = (h && marksOf(h)) || rec0;
        for (const [jid, m] of Object.entries(rec.judges || {})) for (const [cat, v] of Object.entries(m.cats || {})) {
          if (v.dances) for (const [dn, dv] of Object.entries(v.dances)) {
            (dv.places || []).forEach((num, i) => lines.push(["mark", rec.n, h ? h.label || "" : "", dn, rec.round && rec.round.type, cat, jn.get(jid) || jid, num, i + 1, "", m.submitted ? new Date(m.at).toISOString() : "unlocked"].map(q).join(",")));
            (dv.recalls || []).forEach((num) => lines.push(["mark", rec.n, h ? h.label || "" : "", dn, "semi", cat, jn.get(jid) || jid, num, "X", "", m.submitted ? new Date(m.at).toISOString() : "unlocked"].map(q).join(",")));
          }
          if (v.places) v.places.forEach((num, i) => lines.push(["mark", rec.n, h ? h.label || "" : "", h && h.dance, rec.round && rec.round.type, cat, jn.get(jid) || jid, num, i + 1, "", m.submitted ? new Date(m.at).toISOString() : "unlocked"].map(q).join(",")));
          if (v.recalls) v.recalls.forEach((num) => lines.push(["mark", rec.n, h ? h.label || "" : "", h && h.dance, "semi", cat, jn.get(jid) || jid, num, "X", "", m.submitted ? new Date(m.at).toISOString() : "unlocked"].map(q).join(",")));
          if (v.scores) for (const [num, sv] of Object.entries(v.scores)) lines.push(["score", rec.n, h ? h.label || "" : "", h && h.dance, rec.round && rec.round.type, cat, jn.get(jid) || jid, num, sv, JudgeChecks.band(sv), m.submitted ? new Date(m.at).toISOString() : "unlocked"].map(q).join(","));
        }
        if (h && judging.roundKey(h) === key) for (const c of judging.heatResult(DATA, h, h ? marksOf(h) : rec).cats) {
          if (c.scores) c.scores.forEach((r) => { if (r.avg != null) lines.push(["score-avg", rec.n, h ? h.label || "" : "", h.dance, rec.round && rec.round.type, c.key, r.n + " judges", r.num, r.avg, r.band, ""].map(q).join(",")); });
          if (c.multi) for (const pd of c.dances) {
            if (pd.result) pd.result.forEach((r) => lines.push(["result", rec.n, h ? h.label || "" : "", pd.dance, "final", c.key, "", r.num, "", r.place, ""].map(q).join(",")));
            if (pd.recall) pd.recall.rows.forEach((r) => lines.push(["result", rec.n, h ? h.label || "" : "", pd.dance, "semi", c.key, "", r.num, r.marks, r.recalled ? "recall" : r.tieAtCut ? "tie at cutoff" : "", ""].map(q).join(",")));
          }
          if (c.overall) c.overall.rows.forEach((r) => lines.push(["overall", rec.n, h ? h.label || "" : "", h.dance, "final", c.key, "", r.num, r.counts.map((v, i) => (i + 1) + ":" + v).join(" "), r.place == null ? "" : (r.tie ? "tie " : "") + r.place, ""].map(q).join(",")));
          if (c.result) c.result.forEach((r) => lines.push(["result", rec.n, h ? h.label || "" : "", h.dance, "final", c.key, "", r.num, "", r.place, ""].map(q).join(",")));
          if (c.recall) c.recall.rows.forEach((r) => lines.push(["result", rec.n, h ? h.label || "" : "", h.dance, "semi", c.key, "", r.num, r.marks, r.recalled ? "recall" : r.tieAtCut ? "tie at cutoff" : "", ""].map(q).join(",")));
        }
      }
      for (const ev of overall()) for (const c of ev.cats) for (const r of c.rows) {
        lines.push(["overall", ev.heats.join(" "), ev.heats.map((x) => { const hh = heatN(x); return hh ? hh.label || "Heat " + x : "Heat " + x; }).join(" "), ev.name, ev.full + " of " + ev.total + " dances submitted", c.key, "", r.num, r.counts.map((v, i) => (i + 1) + ":" + v).join(" "), r.place == null ? "" : (r.tie ? "tie " : "") + r.place, ""].map(q).join(","));
      }
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename=marks-${stamp}.csv`, "Cache-Control": "no-store" });
      return res.end(lines.join("\n") + "\n");
    }
    res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": `attachment; filename=marks-${stamp}.json`, "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ comp: DATA.comp && DATA.comp.name, exportedAt: Date.now(), judges: (DATA.judges || []).map((j) => ({ id: j.id, name: j.name })), marks: MARKS, multis: (DATA.multis || []).map((m) => ({ id: m.id, name: m.name, heats: m.heats })), overall: overall(), multiDanceHeats: multiHeats() }));
  }
  if (p === "/api/dayof" && req.method === "GET") { // day-of scratches and add-ins as a portable list (admin PIN only)
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    return json(res, 200, { edits: store.dayOfEdits(DATA) });
  }
  if (p === "/api/export" && req.method === "GET") {
    if (!isStaff(req, url)) return json(res, 401, { error: "Wrong PIN" });
    const csv = store.exportCsv(DATA);
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=comp.csv", "Cache-Control": "no-store" });
    return res.end(csv);
  }
  // Comp Wall
  // Direct messages
  if (p === "/api/dms/people" && req.method === "GET") {
    return json(res, 200, { people: dmPeople() });
  }
  if (p === "/api/dms" && req.method === "GET") {
    const me = wstr(url.searchParams.get("me"), 81);
    if (!me) return json(res, 400, { error: "Missing name" });
    const k = dmKey(me);
    return json(res, 200, { conversations: dmConversations(k), totalUnread: dmUnread(k) });
  }
  if (p === "/api/dms/thread" && req.method === "GET") {
    const me = wstr(url.searchParams.get("me"), 81), peer = wstr(url.searchParams.get("with"), 81);
    if (!me || !peer) return json(res, 400, { error: "Missing name" });
    const mk = dmKey(me), pk = dmKey(peer);
    const messages = DMS.messages.filter((m) => (m.fromKey === mk && m.toKey === pk) || (m.fromKey === pk && m.toKey === mk)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).map(dmPub);
    const info = dmPerson(peer, "", "");
    return json(res, 200, { peer: info, messages });
  }
  if (p === "/api/dms" && req.method === "POST") {
    const b = await body(req);
    if (!b || typeof b !== "object" || Array.isArray(b)) return json(res, 400, { error: "Invalid message" });
    const from = wstr(typeof b.from === "string" ? b.from : "", 81), to = wstr(typeof b.to === "string" ? b.to : "", 81);
    const text = wstr(typeof b.text === "string" ? b.text : "", DM_MAX_TEXT + 1);
    if (!from || !to) return json(res, 400, { error: "Sender and recipient required" });
    if (from.length > 80 || to.length > 80) return json(res, 400, { error: "Name is too long" });
    if (dmKey(from) === dmKey(to)) return json(res, 400, { error: "You can't message yourself" });
    if (!text) return json(res, 400, { error: "Write a message first" });
    if (text.length > DM_MAX_TEXT) return json(res, 400, { error: "Message is too long (max 1000 characters)" });
    const f = dmPerson(from, wstr(b.fromRole, 30), wstr(b.fromStudio, 60)), t = dmPerson(to, wstr(b.toRole, 30), wstr(b.toStudio, 60));
    const m = { id: wallId(), from: f.name, fromKey: dmKey(from), fromRole: f.role, fromStudio: f.studio, to: t.name, toKey: dmKey(to), toRole: t.role, toStudio: t.studio, text, createdAt: Date.now(), read: false };
    DMS.messages.push(m);
    if (DMS.messages.length > DM_MAX_MESSAGES) DMS.messages = DMS.messages.slice(-DM_MAX_MESSAGES);
    saveDms(); broadcastDm(m);
    return json(res, 200, { ok: true, message: dmPub(m) });
  }
  if (p === "/api/dms/read" && req.method === "POST") {
    const b = await body(req);
    const me = wstr(b && typeof b.me === "string" ? b.me : "", 81), peer = wstr(b && typeof b.with === "string" ? b.with : "", 81);
    if (!me || !peer) return json(res, 400, { error: "Missing name" });
    const k = dmKey(me);
    const n = dmMarkRead(k, dmKey(peer));
    return json(res, 200, { ok: true, marked: n, totalUnread: dmUnread(k) });
  }
  if (p === "/api/wall" && req.method === "GET") {
    return json(res, 200, { posts: wallSorted() });
  }
  if (p.startsWith("/api/wall/photo/") && (req.method === "GET" || req.method === "HEAD")) {
    let file = "";
    try { file = decodeURIComponent(p.slice("/api/wall/photo/".length)); } catch { file = ""; }
    if (!WALL_PHOTO_NAME.test(file)) { res.writeHead(404, { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" }); return res.end("Not found"); }
    return fs.readFile(path.join(WALL_PHOTOS_DIR, file), (err, buf) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" }); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": WALL_PHOTO_TYPES[file.split(".").pop()], "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=86400", "Content-Length": buf.length });
      res.end(req.method === "HEAD" ? undefined : buf);
    });
  }
  if (p === "/api/wall" && req.method === "POST") {
    const b = await body(req, 3.2e6); // photos: up to ~2 MB decoded (~2.7 MB base64)
    if (b && b.__tooBig) return json(res, 400, { error: "Photo is too large (max 2 MB)" });
    const text = wstr(b.text, 601), author = wstr(b.author, 81);
    let photo = null;
    if (b.photo != null && b.photo !== "") {
      photo = wallPhotoDecode(b.photo);
      if (photo.error) return json(res, 400, { error: photo.error });
    }
    if (!text && !photo) return json(res, 400, { error: "Write something or add a photo first" });
    if (text.length > 600) return json(res, 400, { error: "Post is too long (max 600 characters)" });
    if (!author) return json(res, 400, { error: "Author required" });
    if (author.length > 80) return json(res, 400, { error: "Author is too long" });
    const admin = wallPinOk(req, url, b);
    const wantsAnn = b.kind === "announcement" || b.pinned === true;
    const ann = wantsAnn && admin; // announcements/pins need the admin PIN; everyone else posts a normal post
    const post = { id: wallId(), author, role: ann ? (wstr(b.role, 30) || "Organizer") : wstr(b.role, 30), studio: wstr(b.studio, 60), text, kind: ann ? "announcement" : "post", pinned: ann && b.pinned !== false, ts: Date.now(), reactions: {}, replies: [] };
    if (photo) {
      const fname = post.id + "." + photo.ext;
      try { fs.mkdirSync(WALL_PHOTOS_DIR, { recursive: true }); fs.writeFileSync(path.join(WALL_PHOTOS_DIR, fname), photo.buf); }
      catch (e) { console.error("wall photo save failed", e && e.message); return json(res, 500, { error: "Could not save the photo" }); }
      post.photoUrl = "/api/wall/photo/" + fname;
    }
    WALL.posts.push(post);
    wallCap(); saveWall(); broadcastWall("post", post.id);
    return json(res, 200, { ok: true, post });
  }
  {
    const m = p.match(/^\/api\/wall\/([A-Za-z0-9_-]{1,40})(?:\/(reply|react))?$/);
    if (m && (req.method === "POST" || req.method === "DELETE")) {
      const post = WALL.posts.find((x) => x.id === m[1]);
      if (!post) return json(res, 404, { error: "Post not found" });
      if (req.method === "DELETE" && !m[2]) {
        const b = await body(req).catch(() => ({}));
        const author = wstr((b && b.author) || url.searchParams.get("author") || "", 81);
        if (!wallPinOk(req, url, b) && !(author && author === post.author)) return json(res, 403, { error: "You can only delete your own posts" });
        WALL.posts = WALL.posts.filter((x) => x.id !== post.id);
        wallPhotoDelete(post);
        saveWall(); broadcastWall("delete", post.id);
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && m[2] === "reply") {
        const b = await body(req);
        const text = wstr(b.text, 401), author = wstr(b.author, 81);
        if (!text) return json(res, 400, { error: "Write a reply first" });
        if (text.length > 400) return json(res, 400, { error: "Reply is too long (max 400 characters)" });
        if (!author) return json(res, 400, { error: "Author required" });
        if (author.length > 80) return json(res, 400, { error: "Author is too long" });
        const reply = { id: wallId(), author, role: wstr(b.role, 30), studio: wstr(b.studio, 60), text, ts: Date.now() };
        post.replies = Array.isArray(post.replies) ? post.replies : [];
        post.replies.push(reply);
        if (post.replies.length > WALL_MAX_REPLIES) post.replies = post.replies.slice(-WALL_MAX_REPLIES);
        saveWall(); broadcastWall("reply", post.id);
        return json(res, 200, { ok: true, reply, post });
      }
      if (req.method === "POST" && m[2] === "react") {
        const b = await body(req);
        const author = wstr(b.author, 81);
        let emoji = String(b.emoji || "");
        if (emoji === "\u2764") emoji = "\u2764\uFE0F";
        if (!author) return json(res, 400, { error: "Author required" });
        if (!WALL_EMOJIS.includes(emoji)) return json(res, 400, { error: "Unsupported reaction" });
        post.reactions = post.reactions && typeof post.reactions === "object" ? post.reactions : {};
        const list = Array.isArray(post.reactions[emoji]) ? post.reactions[emoji] : [];
        const i = list.indexOf(author);
        let on;
        if (i >= 0) { list.splice(i, 1); on = false; } else { list.push(author); on = true; }
        if (list.length) post.reactions[emoji] = list; else delete post.reactions[emoji];
        saveWall(); broadcastWall("react", post.id);
        return json(res, 200, { ok: true, on, post });
      }
    }
  }
  // Staff name login is only at /staff/<STAFF_TOKEN>. Guessable paths, including /simple-staff.html, 404.
  if (p === "/staff" || p.startsWith("/staff/")) {
    let tok = "";
    try { tok = decodeURIComponent(p.slice("/staff".length).replace(/^\/+/, "").replace(/\/+$/, "")); } catch {}
    if (staffTokenOk(tok)) return sendPub(res, "simple-staff.html");
    res.writeHead(404); return res.end("Not found");
  }
  // Emcee page is only at /emcee/<EMCEE_TOKEN>. The raw HTML path 404s.
  if (p === "/emcee" || p.startsWith("/emcee/")) {
    let tok = "";
    try { tok = decodeURIComponent(p.slice("/emcee".length).replace(/^\/+/, "").replace(/\/+$/, "")); } catch {}
    if (emceeTokenOk(tok)) return sendPub(res, "simple-emcee.html");
    res.writeHead(404); return res.end("Not found");
  }
  if (p === "/numbers.js") {
    const file = path.join(__dirname, "numbers.js");
    return fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(buf);
    });
  }
  if (p === "/conflicts.js") {
    const file = path.join(__dirname, "conflicts.js");
    return fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end("Not found"); }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(buf);
    });
  }
  // static
  const ROUTES = { "/": "/index.html", "/control": "/control.html", "/simple": "/simple.html", "/simple-control": "/simple-control.html", "/simple-setup": "/simple-setup.html", "/competitor": "/simple.html", "/admin": "/simple-control.html", "/setup": "/simple-setup.html", "/judge": "/judge.html" };
  let f = ROUTES[p] || p;
  f = path.normalize(path.join(PUB, f));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  if (path.basename(f) === "simple-staff.html" || path.basename(f) === "simple-emcee.html") { res.writeHead(404); return res.end("Not found"); }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`Listening on :${PORT} (PIN ${PIN}); ${DATA.heats.length} heats, ${BY_CODE.size} login codes`));
if (PUSH.enabled) { setInterval(() => alertTick().catch(() => {}), 60000); setTimeout(() => alertTick().catch(() => {}), 5000); }
