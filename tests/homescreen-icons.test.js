// Home Screen identities: distinct icons/names, token-gated manifests, no PIN in start_url.
const assert = require("assert");
const B = process.env.TEST_BASE || "http://127.0.0.1:18952";
const STAFF = process.env.STAFF_TOKEN || "localtesttoken1234567890abc";
const EMCEE = process.env.EMCEE_TOKEN || "localemceetoken1234567890abc";
const get = async (path) => {
  const r = await fetch(B + path, { redirect: "manual" });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  return { s: r.status, j, text, typ: r.headers.get("content-type") || "" };
};
const ok = (n) => console.log("ok", n);
const hasPin = (s) => /start_url[^"]*["'][^"']*(pin=|\/\d{3,6}\b)/i.test(String(s || ""));
(async () => {
  // Student unchanged
  const student = await get("/competitor");
  assert.strictEqual(student.s, 200);
  assert.ok(/rel="manifest" href="\/competitor\.webmanifest"/.test(student.text));
  assert.ok(/href="\/icon-192\.png"/.test(student.text));
  assert.ok(/apple-mobile-web-app-title" content="Heats"/.test(student.text));
  const sm = await get("/competitor.webmanifest");
  assert.strictEqual(sm.s, 200);
  assert.strictEqual(sm.j.short_name, "Heats");
  assert.strictEqual(sm.j.start_url, "/competitor");
  assert.ok(sm.j.icons.some((i) => i.src === "/icon-192.png"));
  ok("student icon, name, and manifest unchanged");

  // Staff
  const staffPage = await get("/staff/" + STAFF);
  assert.strictEqual(staffPage.s, 200);
  assert.ok(/icon-staff-v3-180\.png/.test(staffPage.text));
  assert.ok(/apple-mobile-web-app-title" content="Staff"/.test(staffPage.text));
  assert.ok(/staff-manifest\.webmanifest\?v=3&t=/.test(staffPage.text));
  assert.strictEqual((await get("/staff-manifest.webmanifest")).s, 404);
  const staffMan = await get("/staff-manifest.webmanifest?t=" + STAFF);
  assert.strictEqual(staffMan.s, 200);
  assert.strictEqual(staffMan.j.short_name, "Staff");
  assert.strictEqual(staffMan.j.name, "Staff");
  assert.strictEqual(staffMan.j.start_url, "/staff/" + STAFF);
  assert.ok(staffMan.j.icons.every((i) => /icon-staff-v3-/.test(i.src)));
  ok("staff has its own icon/name and token-gated manifest");

  // Emcee
  const emceePage = await get("/emcee/" + EMCEE);
  assert.strictEqual(emceePage.s, 200);
  assert.ok(/<title>Emcee · Heat Tracker<\/title>/.test(emceePage.text));
  assert.ok(/icon-emcee-v2-180\.png/.test(emceePage.text));
  assert.ok(/apple-mobile-web-app-title" content="Emcee"/.test(emceePage.text));
  assert.ok(/emcee-manifest\.webmanifest\?v=2&t=/.test(emceePage.text));
  assert.strictEqual((await get("/emcee-manifest.webmanifest")).s, 404);
  assert.strictEqual((await get("/emcee-manifest.webmanifest?t=" + STAFF)).s, 404, "staff token must not unlock emcee manifest");
  const emceeMan = await get("/emcee-manifest.webmanifest?t=" + EMCEE);
  assert.strictEqual(emceeMan.s, 200);
  assert.strictEqual(emceeMan.j.short_name, "Emcee");
  assert.strictEqual(emceeMan.j.name, "Emcee");
  assert.strictEqual(emceeMan.j.start_url, "/emcee/" + EMCEE);
  assert.ok(emceeMan.j.icons.every((i) => /icon-emcee-v2-/.test(i.src)));
  ok("emcee has microphone icon, name Emcee, and token-gated manifest");

  // Admin: public manifest, start at /admin, never a PIN in the URL
  const admin = await get("/admin");
  assert.strictEqual(admin.s, 200);
  assert.ok(/icon-admin-v2-180\.png/.test(admin.text));
  assert.ok(/apple-mobile-web-app-title" content="Admin"/.test(admin.text));
  assert.ok(/rel="manifest" href="\/admin\.webmanifest/.test(admin.text));
  const setup = await get("/setup");
  assert.strictEqual(setup.s, 200);
  assert.ok(/icon-admin-v2-180\.png/.test(setup.text));
  assert.ok(/apple-mobile-web-app-title" content="Admin"/.test(setup.text));
  const am = await get("/admin.webmanifest");
  assert.strictEqual(am.s, 200);
  assert.strictEqual(am.j.short_name, "Admin");
  assert.strictEqual(am.j.start_url, "/admin");
  assert.ok(am.j.icons.every((i) => /icon-admin-v2-/.test(i.src)));
  assert.ok(!hasPin(JSON.stringify(am.j)));
  assert.ok(!hasPin(admin.text) && !hasPin(setup.text));
  ok("admin icon/name; public manifest starts at /admin with no PIN");

  // Judge: public manifest, start at /judge (no code in the URL), gavel icons
  const judge = await get("/judge");
  assert.strictEqual(judge.s, 200);
  assert.ok(/rel="icon" href="\/icon-judge-v1-192\.png/.test(judge.text), "judge favicon is the gavel");
  assert.ok(/apple-touch-icon" href="\/icon-judge-v1-180\.png/.test(judge.text), "judge home-screen icon is the gavel");
  assert.ok(/apple-mobile-web-app-title" content="Judge"/.test(judge.text));
  assert.ok(/rel="manifest" href="\/judge\.webmanifest/.test(judge.text));
  assert.ok(/background:url\(\/logo-bg\.png\)/.test(judge.text), "judge background stays the dancers logo");
  assert.ok(!/gavel\.svg/.test(judge.text));
  const jm = await get("/judge.webmanifest");
  assert.strictEqual(jm.s, 200);
  assert.strictEqual(jm.j.short_name, "Judge");
  assert.strictEqual(jm.j.start_url, "/judge");
  assert.ok(jm.j.icons.every((i) => /icon-judge-v1-/.test(i.src)));
  assert.ok(!hasPin(JSON.stringify(jm.j)) && !/code=/i.test(jm.j.start_url));
  ok("judge has its own gavel icon/name and manifest starting at /judge with no code");

  // icon files exist and are PNG
  for (const p of [
    "/icon-192.png", "/icon-512.png",
    "/icon-staff-v3-180.png", "/icon-staff-v3-192.png", "/icon-staff-v3-512.png",
    "/icon-admin-v2-180.png", "/icon-admin-v2-192.png", "/icon-admin-v2-512.png",
    "/icon-emcee-v2-180.png", "/icon-emcee-v2-192.png", "/icon-emcee-v2-512.png",
    "/icon-judge-v1-180.png", "/icon-judge-v1-192.png", "/icon-judge-v1-512.png",
  ]) {
    const r = await get(p);
    assert.strictEqual(r.s, 200, p);
    assert.ok(r.text.slice(1, 4) === "PNG" || r.text.charCodeAt(0) === 0x89, p + " is png");
  }
  ok("all icon PNG files are public");

  console.log("ALL HOMESCREEN ICON CHECKS PASSED");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
