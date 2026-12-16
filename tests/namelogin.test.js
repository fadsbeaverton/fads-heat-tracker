// Judges sign in with their name. Run against a local test server: TEST_BASE=http://127.0.0.1:18952 STAFF_PIN=... node tests/namelogin.test.js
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
    r = await heat("code=" + encodeURIComponent(a.judge.code));
    assert.strictEqual(r.status, 200);
    ok("old private code still works (phones signed in before)");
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
  const j = fs.readFileSync(path.join(__dirname, "..", "public", "judge.html"), "utf8");
  assert.ok(j.includes('placeholder="Your name"') && !j.includes("6-character code"));
  assert.ok(j.includes("No judge by that name. Check with the organizer."));
  assert.ok(j.includes('localStorage.setItem("judgeCode", code)') && j.includes('localStorage.getItem("judgeCode")'));
  ok("sign-in screen asks for the name and keeps it in localStorage");
  const st = fs.readFileSync(path.join(__dirname, "..", "public", "simple-setup.html"), "utf8");
  assert.ok(!st.includes("New code</button><button class=\"btn danger small\" data-act=\"del\"") && !st.includes("Code <code>"));
  assert.ok(st.includes("/judge?name="));
  ok("Setup Judges shows no codes and links by name");
  console.log(n + " tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
