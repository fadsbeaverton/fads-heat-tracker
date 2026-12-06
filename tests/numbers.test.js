const assert = require("assert");
const fs = require("fs");
const path = require("path");
const NUMBERS = require("../numbers");
const C = require("../conflicts");

const COMP = path.resolve("/workspace/dance-comp-app/comp.before-studio-list-2026-12-05.json");
const trophy = JSON.parse(fs.readFileSync(COMP, "utf8"));

function ok(name, cond, extra) {
  assert(cond, name + (extra != null ? " — " + extra : ""));
  console.log("ok  ", name);
}

const list = NUMBERS.DEFAULT_LEAD_NUMBERS;
ok("27 default numbers, 100–126 with no gaps",
  list.length === 27 &&
  list.every((x, i) => x.number === String(100 + i)));

ok("last-name sort, Alex then Jr then JT Aillon",
  list[0].name === "Alex Aillon" && list[1].name === "Jr Aillon" && list[2].name === "JT Aillon");
ok("Wayne Allen follows the Aillons", list[3].name === "Wayne Allen");
ok("Jenna Bayer then Ray Bayer", list[4].name === "Jenna Bayer" && list[5].name === "Ray Bayer");
ok("Kyle Woock is last at 126", list[26].name === "Kyle Woock" && list[26].number === "126");

const trophyLeads = new Set();
for (const h of trophy.heats) {
  for (const e of h.entries || []) {
    const n = String(e.lead || "").trim();
    if (n) trophyLeads.add(n.toLowerCase());
  }
}
const proNames = trophy.pros.map((p) => p.name.trim());
const defaultNames = new Set(list.map((x) => x.name.trim().toLowerCase()));
ok("every Trophy Ball pro is in the default list", proNames.every((n) => defaultNames.has(n.toLowerCase())), proNames.filter((n) => !defaultNames.has(n.toLowerCase())).join(", "));
ok("every heat lead is in the default list", [...trophyLeads].every((n) => defaultNames.has(n)), [...trophyLeads].filter((n) => !defaultNames.has(n)).join(", "));
ok("all 21 pros are included", proNames.length === 21);

const assigned = NUMBERS.peopleWithLeadNumbers(trophy);
ok("peopleWithLeadNumbers returns 27 in order", assigned.length === 27 && assigned[0].number === "100" && assigned[26].number === "126");
const nums = assigned.map((p) => p.number);
ok("no duplicate default numbers", nums.length === new Set(nums).size);

ok("Megan Whetstone (pro who does not lead) still gets 125", assigned.find((p) => p.name === "Megan Whetstone").number === "125");
ok("Jenna Bayer (pro who does not lead) still gets 104", assigned.find((p) => p.name === "Jenna Bayer").number === "104");
ok("student lead Kyle Woock gets 126", assigned.find((p) => p.name === "Kyle Woock").number === "126");
ok("Chris Gee is 109", NUMBERS.defaultNumberFor("Chris Gee") === "109");

const d = JSON.parse(JSON.stringify(trophy));
const chris = d.pros.find((p) => p.name === "Chris Gee");
ok("default used when no stored number", NUMBERS.leadNumberOf(chris) === "109");
chris.number = "200";
ok("Setup override wins over the default", NUMBERS.leadNumberOf(chris) === "200");
delete chris.number;
ok("clearing the override restores the default", NUMBERS.leadNumberOf(chris) === "109");

NUMBERS.applyDefaultLeadNumbers(d);
ok("apply fills missing numbers onto records", d.pros.find((p) => p.name === "Alex Aillon").number === "100");
ok("apply does not overwrite an override", (() => { chris.number = "200"; NUMBERS.applyDefaultLeadNumbers(d); return chris.number === "200"; })());

const r = C.findConflicts(trophy);
ok("Trophy Ball with default numbers has no hard conflicts", r.counts.hard === 0, JSON.stringify(r.hard));
ok("Trophy Ball with default numbers has no warnings", r.counts.warnings === 0, JSON.stringify(r.warnings));
ok("findConflicts sees the default lead numbers (no duplicate-number flag)", !r.hard.some((x) => x.rule === "dup-lead-number"));

const clash = JSON.parse(JSON.stringify(trophy));
clash.pros.find((p) => p.name === "Chris Gee").number = "100";
const r2 = C.findConflicts(clash);
ok("overriding Chris to 100 conflicts with Alex Aillon",
  r2.hard.some((x) => x.rule === "dup-lead-number" && /100/.test(x.text) && /Chris Gee/.test(x.text) && /Alex Aillon/.test(x.text)),
  JSON.stringify(r2.hard));

console.log("NUMBER LIST");
for (const p of list) console.log(p.number + " - " + p.name);
console.log("ALL NUMBER TESTS PASSED");
