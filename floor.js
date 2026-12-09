// Floor order with split heats. In the comp data each ballroom of a split heat is its own item (its own n), e.g. n=212 "Heat 175" Ballroom A
// and n=213 "Heat 175" Ballroom B. For the floor they are ONE heat: consecutive items with the same printed label and day, both with a
// ballroom, form a group. The floor always points at the FIRST item of a group (state.currentHeat), Next/Prev/Jump move by whole group,
// and every item of the current group counts as on the floor. Items that are not split are groups of one, so nothing changes for them.
// n is the 1-based position in the heats list (heats[n-1]).
function sameGroup(a, b) {
  return !!(a && b && a.ballroom && b.ballroom && a.label && a.label === b.label && String(a.day || "") === String(b.day || ""));
}
function build(heats) {
  heats = heats || [];
  const start = [], end = [], idx = [];
  let g = -1;
  for (let i = 0; i < heats.length; i++) {
    if (i > 0 && sameGroup(heats[i - 1], heats[i])) { start[i] = start[i - 1]; idx[i] = g; }
    else { g++; start[i] = i + 1; idx[i] = g; }
  }
  for (let i = heats.length - 1; i >= 0; i--) end[i] = i + 1 < heats.length && start[i + 1] === start[i] ? end[i + 1] : i + 1;
  const at = (arr, n, dflt) => { const v = arr[Number(n) - 1]; return v == null ? dflt : v; };
  return {
    size: heats.length,
    groups: g + 1,
    start: (n) => at(start, n, Number(n)),
    end: (n) => at(end, n, Number(n)),
    idx: (n) => at(idx, n, null),
    split: (n) => at(end, n, Number(n)) > at(start, n, Number(n)),
    // all item numbers of the group containing n
    items: (n) => { const s = at(start, n, Number(n)), e = at(end, n, Number(n)); const out = []; for (let k = s; k <= e; k++) out.push(k); return out; },
  };
}
// One floor step. st = { currentHeat, awardsAfter }; breakAt(n) -> truthy when a scheduled break (awards, lunch...) follows item n.
// A break follows the LAST item of a group. While a break is on the floor, currentHeat stays on the first item of the heat before it.
// Returns a new { currentHeat, awardsAfter }.
function step(fl, st, action, breakAt) {
  const max = fl.size;
  let cur = fl.start(st.currentHeat), aw = st.awardsAfter == null ? null : st.awardsAfter;
  if (action === "next") {
    if (aw != null) { const e = fl.end(aw); aw = null; if (e < max) cur = e + 1; }
    else if (breakAt(fl.end(cur))) aw = fl.end(cur);
    else cur = Math.min(max, fl.end(cur) + 1);
  } else if (action === "prev") {
    if (aw != null) aw = null;
    else if (cur > 1 && breakAt(cur - 1)) { aw = cur - 1; cur = fl.start(cur - 1); }
    else cur = fl.start(Math.max(1, cur - 1));
  }
  return { currentHeat: cur, awardsAfter: aw };
}
// Jump to a heat by item number: lands on the first item of that heat.
const jumpTo = (fl, n) => fl.start(Math.max(1, Math.min(fl.size, Number(n))));
module.exports = { sameGroup, build, step, jumpTo };
