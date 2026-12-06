const assert = require("assert");
const fs = require("fs");
const path = require("path");
const C = require("../conflicts");

const COMP = path.resolve("/workspace/dance-comp-app/comp.before-studio-list-2026-12-05.json");
const trophy = JSON.parse(fs.readFileSync(COMP, "utf8"));

function ok(name, cond, extra) {
  assert(cond, name + (extra != null ? " — " + extra : ""));
  console.log("ok  ", name);
}

function heat(n, entries, extra) {
  return Object.assign({ n, dance: "Waltz", style: "Closed", session: "", minute: 1000 + n * 2, time: "7:00 PM", entries }, extra || {});
}
function entry(o) { return o; }

function base() {
  return {
    students: [
      { id: "s1", name: "Maile Crowder" },
      { id: "s11", name: "Christina Truesdale" },
    ],
    pros: [
      { id: "p13", name: "Chris Gee" },
      { id: "p7", name: "Kacey Bicking" },
      { id: "p2", name: "Alex Aillon" },
    ],
    heats: [],
    events: [
      { title: "Smooth", from: 1, to: 12 },
      { title: "Rhythm", from: 13, to: 24 },
    ],
    breaks: [],
  };
}

// --- synthetic hard conflicts ---
{
  const d = base();
  d.heats = [heat(12, [
    entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" }),
    entry({ studentId: "s11", proId: "p13", couple: 111, lead: "Chris Gee", follow: "Christina Truesdale" }),
  ])];
  const r = C.findConflicts(d);
  ok("same person by id is a hard conflict", r.hard.length === 1 && r.hard[0].rule === "same-person", JSON.stringify(r.hard));
  ok("wording: in two couples", r.hard[0].text === "Heat 12 - Chris Gee is in two couples.", r.hard[0].text);
  ok("jumps to that heat", r.hard[0].jump && r.hard[0].jump.tab === "heats" && r.hard[0].jump.n === 12);
}

{
  const d = base();
  d.heats = [heat(8, [
    entry({ studentId: "s1", proId: "p13", couple: 107, lead: "Chris Gee", follow: "Maile Crowder" }),
    entry({ studentId: "s11", couple: 111, lead: "chris  gee", follow: "Christina Truesdale" }),
  ])];
  const r = C.findConflicts(d);
  ok("same person by normalized name (no shared id)", r.hard.some((x) => x.rule === "same-person" && /Chris Gee/i.test(x.text)), JSON.stringify(r.hard));
}

{
  const d = base();
  d.heats = [heat(5, [
    entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" }),
    entry({ studentId: "s11", proId: "p7", couple: "101", lead: "Kacey Bicking", follow: "Christina Truesdale" }),
  ])];
  const r = C.findConflicts(d);
  ok("duplicate couple number in a heat", r.hard.some((x) => x.rule === "dup-couple" && x.text === "Heat 5 - Couple number 101 is used twice."), JSON.stringify(r.hard));
}

{
  const d = base();
  d.pros[0].number = "112";
  d.pros[1].number = 112;
  d.heats = [heat(1, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })])];
  const r = C.findConflicts(d);
  const hit = r.hard.find((x) => x.rule === "dup-lead-number");
  ok("one lead number on two leads", !!hit, JSON.stringify(r.hard));
  ok("lead-number wording names both", hit && /Lead number 112 is assigned to /.test(hit.text) && /Chris Gee/.test(hit.text) && /Kacey Bicking/.test(hit.text), hit && hit.text);
  ok("lead-number jumps to Numbers", hit && hit.jump && hit.jump.tab === "numbers");
}

// --- warnings ---
{
  const d = base();
  d.breaks = [{ id: "b1", type: "custom", afterHeat: 12, minutes: 5, label: "Costume change", title: "Costume change" }];
  d.heats = [
    heat(12, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1192, style: "Closed", dance: "Foxtrot" }),
    heat(13, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1199, style: "Closed", dance: "Cha Cha" }),
  ];
  const r = C.findConflicts(d);
  const chrisC = r.warnings.find((x) => x.rule === "costume-change" && x.names.includes("Chris Gee"));
  ok("costume-change warning, not also a style warning for the same pair", !!chrisC && !r.warnings.some((x) => x.rule === "style-change"), JSON.stringify(r.warnings));
  ok("costume wording", chrisC && chrisC.text === "Heats 12–13 - Chris Gee dances again right after the costume change.", chrisC && chrisC.text);
  ok("Maile also flagged for costume change", r.items.filter((x) => x.rule === "costume-change").length === 2, r.items.filter((x) => x.rule === "costume-change").map((x) => x.text).join(" | "));
}

{
  const d = base();
  d.breaks = [];
  d.heats = [
    heat(12, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1192 }),
    heat(13, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1199 }),
  ];
  const r = C.findConflicts(d);
  const hit = r.warnings.find((x) => x.names.includes("Chris Gee") && x.rule === "style-change");
  ok("Smooth into Rhythm with no costume break", !!hit, JSON.stringify(r.warnings));
  ok("style-change wording", hit && hit.text === "Heats 12–13 - Chris Gee goes from Smooth into Rhythm with no time to change.", hit && hit.text);
}

{
  const d = base();
  d.events = [];
  d.heats = [
    heat(5, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1178 }),
    heat(6, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1179 }),
  ];
  const r = C.findConflicts(d);
  const hit = r.warnings.find((x) => x.rule === "tight-time" && x.names.includes("Chris Gee"));
  ok("heats 1 minute apart is a warning", !!hit, JSON.stringify(r.warnings));
  ok("tight-time wording", hit && hit.text === "Heats 5–6 - Chris Gee has heats 1 minute apart.", hit && hit.text);
}

{
  const d = base();
  d.events = [];
  d.heats = [
    heat(5, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1178 }),
    heat(6, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1180 }),
  ];
  const r = C.findConflicts(d);
  ok("default 2-minute gap is not under 2", r.counts.total === 0, JSON.stringify(r));
  const tight = C.findConflicts(d, { minGapMin: 3 });
  ok("configurable gap flags a 2-minute spacing", tight.warnings.some((x) => x.rule === "tight-time"), JSON.stringify(tight.warnings));
}

{
  const d = base();
  d.heats = [
    heat(12, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1192 }),
    heat(13, [entry({ studentId: "s11", proId: "p7", couple: 111, lead: "Kacey Bicking", follow: "Christina Truesdale" })], { minute: 1199 }),
    heat(14, [entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" })], { minute: 1204 }),
  ];
  const r = C.findConflicts(d);
  ok("not back-to-back: skipping a heat is not a style warning", !r.warnings.some((x) => x.rule === "style-change" && x.names.includes("Chris Gee")), JSON.stringify(r.warnings));
}

{
  const d = base();
  d.heats = [heat(12, [
    entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" }),
    entry({ studentId: "s11", proId: "p13", couple: 111, lead: "Chris Gee", follow: "Christina Truesdale", scratched: true }),
  ])];
  const r = C.findConflicts(d);
  ok("scratched entry is ignored for same-person", r.counts.hard === 0, JSON.stringify(r));
}

{
  const d = base();
  d.heats = [heat(12, [
    entry({ studentId: "s1", proId: "p13", couple: 101, lead: "Chris Gee", follow: "Maile Crowder" }),
    entry({ studentId: "s11", proId: "p13", couple: 111, lead: "Chris Gee", follow: "Christina Truesdale", maybe: true }),
  ])];
  const r = C.findConflicts(d);
  ok("maybe entry still counts", r.hard.some((x) => x.rule === "same-person"), JSON.stringify(r));
}

// --- Trophy Ball ---
{
  const r = C.findConflicts(trophy);
  console.log("TROPHY_BALL", JSON.stringify(r.counts), r.items.map((x) => x.severity + " " + x.text).join("\n") || "(none)");
  ok("Trophy Ball has no hard conflicts", r.counts.hard === 0, JSON.stringify(r.hard));
  ok("Trophy Ball has no warnings at the default 2-minute gap", r.counts.warnings === 0, JSON.stringify(r.warnings));
  ok("Trophy Ball is clean", r.counts.total === 0);
}

ok("default gap is 2", C.DEFAULT_MIN_GAP_MIN === 2);
console.log("ALL CONFLICT TESTS PASSED");
