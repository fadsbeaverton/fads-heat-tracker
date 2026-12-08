const assert = require("assert");
const fs = require("fs");
const path = require("path");
const STAFF = require("../staff");
const store = require("../comp-store");

// The Holiday Dance Classic shape: 4 students with codes (no staff) and the 6 staff as pros with staff:true. Made-up codes only.
const data = {
  comp: { name: "Sample Comp" },
  students: ["Sample Student A", "Sample Student B", "Sample Student C", "Sample Student D"].map((name, i) => ({ id: "s" + (i + 1), name, level: "", proId: "", code: "CODE" + (i + 1) })),
  pros: ["Alex Aillon", "Jessi Aillon", "Megan Whetstone", "Christopher Gee", "Maile Crowder", "Kacey Bicking"].map((name, i) => ({ id: "p" + (i + 1), name, staff: true })),
  heats: [],
};
data.pros.push({ id: "p7", name: "Sample Pro X" });

const EXPECTED = [
  "Alex Aillon",
  "Christopher Gee",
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
ok("staff are the six pros p1..p6", ["p1", "p2", "p3", "p5", "p6", "p4"].every((id) => list.some((p) => p.id === id)));
ok("students are not staff", !list.some((p) => p.id.startsWith("s")));
ok("an unflagged pro is not staff", !STAFF.findStaff(data, "p7", "") && !STAFF.findStaff(data, "", "Sample Pro X"));
ok("old spelling Chris Gee is not a default", !STAFF.isStaffPerson({ name: "Chris Gee" }));
ok("findStaff by id and name", STAFF.findStaff(data, "p2", "").name === "Jessi Aillon" && STAFF.findStaff(data, "", "jessi aillon").id === "p2");
ok("findStaff Maile by id", STAFF.findStaff(data, "p5", "").name === "Maile Crowder");
ok("default flag respects staff:false", !STAFF.isStaffPerson({ name: "Christopher Gee", staff: false }));
ok("staff:true adds a non-default person", STAFF.isStaffPerson({ name: "Chelsea Blandford", staff: true }));

const d = JSON.parse(JSON.stringify(data));
const jessi = store.apply(d, { action: "set-staff", id: "p2", staff: false });
ok("set-staff off removes Jessi", jessi.ok && jessi.person.staff === false && !STAFF.staffList(d).some((p) => p.name === "Jessi Aillon"));
const chelsea = store.apply(d, { action: "set-staff", id: "p7", staff: true });
ok("set-staff on adds a pro", chelsea.ok && chelsea.person.staff === true && STAFF.staffList(d).some((p) => p.name === "Sample Pro X" && p.id === "p7"));

console.log("ALL STAFF FLAG TESTS PASSED");
