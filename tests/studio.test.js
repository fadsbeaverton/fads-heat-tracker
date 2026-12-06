const assert = require("assert");
const fs = require("fs");
const path = require("path");
const S = require("../studio");

const t = (name, fn) => { fn(); console.log("ok", name); };
const mkStu = (id, name, studio) => ({ id, name, studio });
const by = (arr) => new Map(arr.map((s) => [s.id, { ...s, studio: S.studioOf(s) }]));

t("blank studio defaults to Fred Astaire Beaverton", () => {
  assert.strictEqual(S.studioOf({}), S.DEFAULT_STUDIO);
  assert.strictEqual(S.studioOf({ studio: "  " }), S.DEFAULT_STUDIO);
  assert.strictEqual(S.studioOf({ studio: "  Fred Astaire Portland  " }), "Fred Astaire Portland");
});
t("studioName trims and caps length", () => {
  assert.strictEqual(S.studioName("  A   B  "), "A B");
  assert.strictEqual(S.studioName("x".repeat(100)).length, 80);
  assert.strictEqual(S.studioName(null), "");
});
t("uniqueStudios sorts and defaults blanks", () => {
  assert.deepStrictEqual(S.uniqueStudios([mkStu("a","A",""), mkStu("b","B","Zulu"), mkStu("c","C","Alpha")]), ["Alpha", "Fred Astaire Beaverton", "Zulu"]);
});
t("toggleStudio keeps at least one and caps at two", () => {
  assert.deepStrictEqual(S.toggleStudio(["A"], "A"), ["A"]);
  assert.deepStrictEqual(S.toggleStudio(["A"], "B"), ["A", "B"]);
  assert.deepStrictEqual(S.toggleStudio(["A", "B"], "A"), ["B"]);
  assert.deepStrictEqual(S.toggleStudio(["A", "B"], "C"), ["B", "C"]);
});

const compPath = [
  "/workspace/dance-comp-app/comp.before-menu-dropdown-2026-12-05.json",
  path.join(__dirname, "..", "comp.json"),
].find((p) => fs.existsSync(p));
assert(compPath, "need Trophy Ball comp data");
const DATA = JSON.parse(fs.readFileSync(compPath, "utf8"));
const students = (DATA.students || []).map((s) => ({ id: s.id, name: s.name, studio: S.studioOf(s) }));
const built = S.buildStudioHeats(DATA, by(students));

t("Trophy Ball: one default studio and every heat has a studio student", () => {
  assert.deepStrictEqual(S.uniqueStudios(students), ["Fred Astaire Beaverton"]);
  assert.strictEqual(built.heats.length, DATA.heats.length);
  assert.ok(built.heats.every((h) => h.couples.length >= 1));
});
t("Trophy Ball sessions are Smooth (1-12) and Rhythm (13-24)", () => {
  assert.deepStrictEqual(built.sessions.map((s) => [s.title, s.from, s.to]), [["Smooth", 1, 12], ["Rhythm", 13, 24]]);
  assert.ok(built.heats.filter((h) => h.n <= 12).every((h) => h.sessionId === "e-smooth"));
  assert.ok(built.heats.filter((h) => h.n >= 13).every((h) => h.sessionId === "e-rhythm"));
});
t("session filter: Smooth is heats 1-12", () => {
  const rows = S.filterStudioHeats(built.heats, { sessionId: "e-smooth" });
  assert.deepStrictEqual(rows.map((h) => h.n), DATA.heats.filter((h) => h.n >= 1 && h.n <= 12).map((h) => h.n));
});
t("student filter: only that student's heats and couples", () => {
  const maile = students.find((s) => s.name === "Maile Crowder");
  assert(maile);
  const rows = S.filterStudioHeats(built.heats, { studentId: maile.id });
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((h) => h.couples.every((c) => c.studentId === maile.id)));
  const all = DATA.heats.filter((h) => (h.entries || []).some((e) => e.studentId === maile.id)).map((h) => h.n);
  assert.deepStrictEqual(rows.map((h) => h.n), all);
});
t("studio filter drops heats with no matching student", () => {
  const chris = DATA.students.find((s) => s.name === "Maile Crowder");
  const mixed = students.map((s) => s.id === chris.id ? { ...s, studio: "Other" } : s);
  const b2 = S.buildStudioHeats(DATA, by(mixed));
  const onlyOther = S.filterStudioHeats(b2.heats, { studios: ["Other"] });
  const onlyBeav = S.filterStudioHeats(b2.heats, { studios: ["Fred Astaire Beaverton"] });
  assert.ok(onlyOther.length >= 1);
  assert.ok(onlyOther.every((h) => h.couples.every((c) => c.studio === "Other")));
  assert.ok(onlyBeav.every((h) => !h.couples.some((c) => c.studentId === chris.id)));
});
t("studentsInHeats is unique and sorted", () => {
  const list = S.studentsInHeats(built.heats);
  const names = list.map((s) => s.name);
  assert.deepStrictEqual(names, names.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })));
  assert.strictEqual(new Set(list.map((s) => s.id)).size, list.length);
});
t("heats with no students are omitted from the master list", () => {
  const empty = S.buildStudioHeats({ heats: [{ n: 1, dance: "Waltz", entries: [] }] }, new Map());
  assert.deepStrictEqual(empty.heats, []);
});


t("Oregon studio views: Beaverton default, LO, Both", () => {
  assert.deepStrictEqual(S.studiosForView(), [S.DEFAULT_STUDIO]);
  assert.deepStrictEqual(S.studiosForView("beaverton"), [S.DEFAULT_STUDIO]);
  assert.deepStrictEqual(S.studiosForView("lo"), [S.STUDIO_LAKE_OSWEGO]);
  assert.deepStrictEqual(S.studiosForView("both"), [S.DEFAULT_STUDIO, S.STUDIO_LAKE_OSWEGO]);
});
t("LO view of Trophy Ball is empty; Beaverton has all 24 heats", () => {
  const lo = S.filterStudioHeats(built.heats, { studios: S.studiosForView("lo") });
  const be = S.filterStudioHeats(built.heats, { studios: S.studiosForView("beaverton") });
  const both = S.filterStudioHeats(built.heats, { studios: S.studiosForView("both") });
  assert.strictEqual(lo.length, 0);
  assert.strictEqual(be.length, 24);
  assert.strictEqual(both.length, 24);
  assert.strictEqual(S.emptyStudioMessage("lo", lo.length), "No Lake Oswego heats yet.");
  assert.strictEqual(S.emptyStudioMessage("beaverton", be.length), "");
});
t("Both tags only Lake Oswego couples with LO", () => {
  assert.strictEqual(S.coupleStudioTag(S.DEFAULT_STUDIO, "both"), "");
  assert.strictEqual(S.coupleStudioTag(S.STUDIO_LAKE_OSWEGO, "both"), "LO");
  assert.strictEqual(S.coupleStudioTag(S.STUDIO_LAKE_OSWEGO, "lo"), "");
  assert.strictEqual(S.coupleStudioTag(S.STUDIO_LAKE_OSWEGO, "beaverton"), "");
});

console.log("ALL STUDIO RULE TESTS PASSED");
