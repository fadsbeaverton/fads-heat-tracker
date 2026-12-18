// Judges sign in with their name only; students keep their codes. Run against a local test server: TEST_BASE=http://127.0.0.1:18952 STAFF_PIN=... node tests/namelogin.test.js
const assert = require("assert");
const fs = require("fs"), path = require("path");
const B = process.env.TEST_BASE || "http://127.0.0.1:18952";
const PIN = process.env.STAFF_PIN || "4455";
let n = 0;
const ok = (name) => { n++; console.log("ok", name); };
const admin = (b) => fetch(B + "/api/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: PIN, ...b }) }).then((r) => r.json());
const heat = (q) => fetch(B + "/api/judge/heat?" + q).then(async (r) => ({ status: r.status, body: await r.json() }));
(async () => {
  const a = await admin({ action: "add-judge", name: "Name Login Test" });
  assert.ok(a.judge, "judge added");
  try {
    let r = await heat("name=" + encodeURIComponent("  name   LOGIN test "));
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.judge.name, "Name Login Test");
    ok("name matches ignoring case and extra spaces");
    r = await heat("code=" + encodeURIComponent("Name Login Test"));
    assert.strictEqual(r.status, 200);
    ok("?code= also accepts the name");
    assert.ok(!a.judge.code, "new judges get no code");
    ok("no code is generated for a new judge");
    r = await heat("code=ABCDEF");
    assert.strictEqual(r.status, 404);
    ok("a 6-letter code is rejected for judges");
    const nc = await admin({ action: "new-judge-code", id: a.judge.id });
    assert.ok(nc.error, "new-judge-code is gone");
    ok("judge code regeneration is removed");
    r = await heat("name=Nobody%20Here");
    assert.strictEqual(r.status, 404); assert.strictEqual(r.body.error, "No judge by that name");
    ok("unknown name is rejected");
    const s = await fetch(B + "/api/judge/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "name login test", items: [] }) }).then((x) => x.status);
    assert.strictEqual(s, 200);
    ok("sync (re-send of marks) accepts the name in the code field");
    const dup = await admin({ action: "add-judge", name: "name login test" });
    assert.ok(dup.error, "duplicate name blocked");
    ok("duplicate judge names are blocked in Setup");
  } finally {
    await admin({ action: "delete-judge", id: a.judge.id });
  }
  // students keep their 6-letter codes and can still sign in with them
  const before = await fetch(B + "/api/data?pin=" + PIN).then((r) => r.json());
  const st0 = await admin({ action: "add-student", name: "Code Keep Test" }).catch(() => null);
  const after = await fetch(B + "/api/data?pin=" + PIN).then((r) => r.json());
  const known = new Set((before.students || []).map((x) => x.id));
  const ns = (after.students || []).find((x) => !known.has(x.id) && x.name === "Code Keep Test");
  assert.ok(ns && /^[A-Z0-9]{6}$/.test(ns.code), "new student gets a 6-character code");
  ok("students still get a 6-character code");
  try {
    const me = await fetch(B + "/api/me?code=" + encodeURIComponent(ns.code));
    assert.strictEqual(me.status, 200);
    ok("student code still signs in");
    const anyStu = (after.students || []).find((x) => x.code);
    assert.ok(anyStu);
  } finally {
    await admin({ action: "delete-student", id: ns.id });
  }

  const j = fs.readFileSync(path.join(__dirname, "..", "public", "judge.html"), "utf8");
  assert.ok(j.includes('placeholder="Your name"') && !j.includes("6-character code"));
  assert.ok(j.includes("No judge by that name. Check with the organizer."));
  assert.ok(j.includes('localStorage.setItem("judgeCode", code)') && j.includes('localStorage.getItem("judgeCode")'));
  ok("sign-in screen asks for the name and keeps it in localStorage");
  const st = fs.readFileSync(path.join(__dirname, "..", "public", "simple-setup.html"), "utf8");
  assert.ok(!st.includes("New code</button><button class=\"btn danger small\" data-act=\"del\"") && !st.includes("Code <code>"));
  assert.ok(st.includes("/judge?name="));
  assert.ok(!st.includes("new-judge-code"));
  assert.ok(!j.includes('get("code")'), "judge page ignores ?code=");
  assert.ok(!j.includes('removeItem("judgeCode")') || j.split('removeItem("judgeCode")').length === 2, "judge sign-in only cleared by Sign out");
  const stu = fs.readFileSync(path.join(__dirname, "..", "public", "simple.html"), "utf8");
  assert.ok(!stu.includes('r.kind === "bad" || r.kind === "rate") { localStorage.removeItem'), "rate limit does not sign a student out");
  ok("Setup Judges shows no codes and links by name");
  console.log(n + " tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
