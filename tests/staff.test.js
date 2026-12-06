const assert = require("assert");
const fs = require("fs");
const path = require("path");
const STAFF = require("../staff");
const store = require("../comp-store");

const COMP = path.resolve("/workspace/dance-comp-app/comp.before-studio-list-2026-12-05.json");
const data = JSON.parse(fs.readFileSync(COMP, "utf8"));

const EXPECTED = [
  "Alex Aillon",
  "Chris Gee",
  "Jessi Aillon",
  "Kacey Bicking",
  "Maile Crowder",
  "Megan Whetstone",
];

function ok(name, cond, extra) {
  assert(cond, name + (extra != null ? " — " + extra : ""));
  console.log("ok  ", name);
}

const list = STAFF.staffList(data);
ok("exactly six staff", list.length === 6, list.map((p) => p.name).join(", "));
ok("spellings and alpha order", list.map((p) => p.name).join("|") === EXPECTED.join("|"), list.map((p) => p.name).join("|"));
ok("Jessi is the student record", list.find((p) => p.name === "Jessi Aillon").id === "s5");
ok("Maile is the student record", list.find((p) => p.name === "Maile Crowder").id === "s1");
ok("Alex/Chris/Kacey/Megan are pros",
  list.find((p) => p.name === "Alex Aillon").id === "p2" &&
  list.find((p) => p.name === "Chris Gee").id === "p13" &&
  list.find((p) => p.name === "Kacey Bicking").id === "p7" &&
  list.find((p) => p.name === "Megan Whetstone").id === "p4");

ok("JT Aillon is not staff", !STAFF.findStaff(data, "p6", "") && !STAFF.isStaffPerson(data.pros.find((p) => p.id === "p6")));
ok("Jr Aillon is not staff", !STAFF.findStaff(data, "p11", ""));
ok("Chelsea Blandford is not staff", !STAFF.findStaff(data, "p1", "") && !STAFF.findStaff(data, "", "Chelsea Blandford"));
ok("findStaff Jessi by id and name", STAFF.findStaff(data, "s5", "").name === "Jessi Aillon" && STAFF.findStaff(data, "", "jessi aillon").id === "s5");
ok("findStaff Maile by id", STAFF.findStaff(data, "s1", "").name === "Maile Crowder");
ok("default flag respects staff:false", !STAFF.isStaffPerson({ name: "Chris Gee", staff: false }));
ok("staff:true adds a non-default person", STAFF.isStaffPerson({ name: "Chelsea Blandford", staff: true }));

const d = JSON.parse(JSON.stringify(data));
const jessi = store.apply(d, { action: "set-staff", id: "s5", staff: false });
ok("set-staff off removes Jessi", jessi.ok && jessi.person.staff === false && !STAFF.staffList(d).some((p) => p.name === "Jessi Aillon"));
const chelsea = store.apply(d, { action: "set-staff", id: "p1", staff: true });
ok("set-staff on adds Chelsea", chelsea.ok && chelsea.person.staff === true && STAFF.staffList(d).some((p) => p.name === "Chelsea Blandford" && p.id === "p1"));

console.log("ALL STAFF FLAG TESTS PASSED");
