// "You're up soon" rule (pure functions, no I/O).
// A heat gets an alert when it is the dancer's first heat (of the day) or starts more than GAP_MIN
// minutes after their previous heat starts. Heats that follow closely never alert.
// "Maybe" heats count as heats for the gap, but never alert themselves.
const GAP_MIN = 60;      // gap, in minutes, that must be exceeded between a dancer's heats
const LEAD_MIN = 60;     // alert this many minutes before the heat's (drift-adjusted) time
const STALE_MIN = 15;    // don't send an alert whose heat time passed more than this long ago

// heats: [{ n, minute, day?, maybe? }] for ONE dancer (any order). Returns [{ n, first, gap }] for heats that should alert.
function alertHeats(heats) {
  const list = (heats || []).filter((h) => h && h.minute != null && Number.isFinite(Number(h.minute))).slice().sort((a, b) => a.n - b.n);
  const out = [];
  let prev = null;
  for (const h of list) {
    const sameDay = prev && (prev.day || null) === (h.day || null);
    const gap = sameDay ? Number(h.minute) - Number(prev.minute) : null;
    const first = !sameDay;
    if (!h.maybe && (first || gap > GAP_MIN)) out.push({ n: h.n, first, gap });
    prev = h;
  }
  return out;
}

const lowerAmPm = (t) => String(t || "").replace(/\s*(AM|PM)$/i, (m, x) => x.toLowerCase());
// Short copy: "Heat 17 - Bolero at about 8:23pm. Head to the ballroom."
function alertText(n, dance, time) {
  const d = String(dance || "").trim();
  return "Heat " + n + (d ? " - " + d : "") + " at about " + lowerAmPm(time) + ". Head to the ballroom.";
}

module.exports = { alertHeats, alertText, GAP_MIN, LEAD_MIN, STALE_MIN };
