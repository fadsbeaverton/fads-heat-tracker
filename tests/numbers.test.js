const assert = require("assert");
const NUMBERS = require("../numbers");
const C = require("../conflicts");
const sample = require("./fixture").sampleComp();

function ok(name, cond, extra) {
  assert(cond, name + (extra != null ? " — " + extra : ""));
  console.log("ok  ", name);
}

ok("no names or numbers are baked in", NUMBERS.DEFAULT_LEAD_NUMBERS.length === 0 && NUMBERS.defaultNumberFor("Alex Aillon") === "");
ok("a person with no stored number has none", NUMBERS.leadNumberOf({ name: "Sample Pro 1" }) === "");
const d = JSON.parse(JSON.stringify(sample));
const pro = d.pros[0];
pro.number = "200";
ok("a number saved on a record is used", NUMBERS.leadNumberOf(pro) === "200");
ok("leadNumberForName reads the record", NUMBERS.leadNumberForName("sample pro 1", d) === "200");
NUMBERS.applyDefaultLeadNumbers(d);
ok("apply leaves saved numbers alone and adds none", pro.number === "200" && d.pros[1].number == null);

const list = NUMBERS.peopleWithLeadNumbers(sample);
ok("peopleWithLeadNumbers lists the pros and heat leads once each", list.length === 6 && new Set(list.map((p) => p.name)).size === 6);

const clash = JSON.parse(JSON.stringify(sample));
clash.pros[0].number = "100"; clash.pros[1].number = "100";
const r = C.findConflicts(clash);
ok("two leads sharing a saved number is a hard conflict",
  r.hard.some((x) => x.rule === "dup-lead-number" && /100/.test(x.text)), JSON.stringify(r.hard));
console.log("ALL NUMBER TESTS PASSED");
