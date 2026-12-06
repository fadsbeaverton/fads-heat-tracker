// Run against a local test server (see the bottom) or: EMCEE_TOKEN=... STAFF_TOKEN=... PORT=... node tests/emcee-http.test.js
const assert = require("assert");
const B = process.env.TEST_BASE || "http://localhost:18941";
const PIN = process.env.STAFF_PIN || "4455";
const STAFF = process.env.STAFF_TOKEN || "localtesttoken1234567890abc";
const EMCEE = process.env.EMCEE_TOKEN || "localemceetoken1234567890abc";
const post = async (path, body, headers) => {
  const r = await fetch(B + path, { method: "POST", headers: { "Content-Type": "application/json", ...(headers || {}) }, body: JSON.stringify(body || {}) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const get = async (path, headers) => {
  const r = await fetch(B + path, { headers: headers || {}, redirect: "manual" });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  return { s: r.status, j, text, typ: r.headers.get("content-type") || "" };
};
const ok = (n) => console.log("ok", n);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await wait(1100); // let a prior run's 1s lock expire
  const parked = await post("/api/control", { pin: PIN, heat: 1 });
  assert.strictEqual(parked.s, 200, "reset to heat 1");
  const start = (await get("/api/state")).j;
  assert.ok(start && start.currentHeat === 1, "server up on heat 1");
  const heat0 = start.currentHeat, awards0 = start.awards;

  // Page is only at the secret link
  assert.strictEqual((await get("/emcee")).s, 404);
  assert.strictEqual((await get("/emcee/nope-not-a-real-token-xxxx")).s, 404);
  assert.strictEqual((await get("/simple-emcee.html")).s, 404);
  const page = await get("/emcee/" + EMCEE);
  assert.strictEqual(page.s, 200, "emcee link should serve the page");
  assert.ok(/text\/html/.test(page.typ));
  assert.ok(/Next heat/.test(page.text) && /id="back"/.test(page.text));
  assert.ok(!/Scratch|Setup|Announcement|Jump/.test(page.text), "no edit/setup/announce controls on the page");
  ok("page is only at /emcee/<token>; raw path and bad token 404");

  // Auth: everything mutating rejects staff token and no-auth; emcee token cannot edit or jump
  const rejects = [
    ["emcee no auth", post("/api/emcee", { action: "next" })],
    ["emcee staff token", post("/api/emcee", { action: "next" }, { "X-Staff-Token": STAFF })],
    ["emcee wrong token", post("/api/emcee", { action: "next" }, { "X-Emcee-Token": "x".repeat(EMCEE.length) })],
    ["emcee pin as token", post("/api/emcee", { action: "next", pin: PIN })],
    ["control no auth", post("/api/control", { action: "next" })],
    ["control staff token", post("/api/control", { action: "next" }, { "X-Staff-Token": STAFF })],
    ["control emcee token", post("/api/control", { action: "next" }, { "X-Emcee-Token": EMCEE })],
    ["admin no auth scratch", post("/api/admin", { action: "scratch-entry", heat: 1, ek: "x" })],
    ["admin staff token scratch", post("/api/admin", { action: "scratch-entry", heat: 1, ek: "x" }, { "X-Staff-Token": STAFF })],
    ["admin emcee token scratch", post("/api/admin", { action: "scratch-entry", heat: 1, ek: "x" }, { "X-Emcee-Token": EMCEE })],
    ["admin emcee token add", post("/api/admin", { action: "add-couple", heat: 1, leadId: "p1", followId: "s1" }, { "X-Emcee-Token": EMCEE })],
    ["announce with emcee token on control", post("/api/control", { announcement: "hi" }, { "X-Emcee-Token": EMCEE })],
  ];
  for (const [n, p] of rejects) {
    const r = await p;
    if (r && r._skip) continue;
    assert.ok([401, 403, 404].includes(r.s), n + " -> " + r.s + " " + JSON.stringify(r.j));
  }
  const afterRej = (await get("/api/state")).j;
  assert.strictEqual(afterRej.currentHeat, heat0);
  assert.deepStrictEqual(afterRej.awards, awards0);
  ok("staff token, emcee token and no-auth rejected on edits; floor unchanged");

  // emcee cannot jump or announce on its own endpoint
  const jump = await post("/api/emcee", { action: "jump", heat: 9 }, { "X-Emcee-Token": EMCEE });
  assert.strictEqual(jump.s, 403);
  assert.strictEqual((await get("/api/state")).j.currentHeat, heat0);
  await wait(1100);
  const sneak = await post("/api/emcee", { heat: 9, action: "prev" }, { "X-Emcee-Token": EMCEE });
  assert.strictEqual(sneak.s, 200);
  assert.strictEqual((await get("/api/state")).j.currentHeat, heat0, "prev on heat 1 stays on 1; heat:9 ignored");
  await wait(1100);
  const ann = await post("/api/emcee", { action: "next", announcement: "please don't", heat: 9 }, { "X-Emcee-Token": EMCEE });
  // next is allowed but announcement must be ignored — we'll undo this move
  assert.strictEqual(ann.s, 200);
  assert.ok(!((ann.j.state && ann.j.state.announcement) === "please don't"));
  const afterAnn = (await get("/api/state")).j;
  assert.ok(afterAnn.currentHeat !== heat0 || afterAnn.awards, "next should have moved");
  // a sneak heat:9 in the same body must not jump
  assert.ok(afterAnn.currentHeat <= heat0 + 1, "must not jump; only one next step");
  await wait(1100);
  const back = await post("/api/emcee", { action: "prev" }, { "X-Emcee-Token": EMCEE });
  assert.strictEqual(back.s, 200);
  // prev may leave scheduleFrozen; jump via admin PIN back to start for a clean slate
  const reset = await post("/api/control", { pin: PIN, heat: heat0 });
  assert.strictEqual(reset.s, 200);
  assert.strictEqual((await get("/api/state")).j.currentHeat, heat0);
  ok("emcee token cannot jump or announce; next/prev work");

  // SSE broadcast
  const events = [];
  const ac = new AbortController();
  (async () => {
    try {
      const r = await fetch(B + "/api/stream", { signal: ac.signal });
      const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value);
        let i; while ((i = buf.indexOf("\n\n")) >= 0) {
          const m = buf.slice(0, i); buf = buf.slice(i + 2);
          const d = m.split("\n").find((l) => l.startsWith("data: "));
          if (d) events.push(JSON.parse(d.slice(6)));
        }
      }
    } catch {}
  })();
  await wait(1100);
  const n0 = events.length;
  const nxt = await post("/api/emcee", { action: "next" }, { "X-Emcee-Token": EMCEE });
  assert.strictEqual(nxt.s, 200);
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(events.length > n0, "SSE after emcee next");
  assert.ok(events[events.length - 1].currentHeat !== heat0 || events[events.length - 1].awards);
  ok("emcee next broadcasts over SSE");

  // double-tap: two nexts in the same tick — second is 429 and floor only moved once
  // first wait for the 1s lock from the previous next to expire
  await new Promise((r) => setTimeout(r, 1100));
  const mid = (await get("/api/state")).j.currentHeat;
  const midA = (await get("/api/state")).j.awards;
  const [a, b] = await Promise.all([
    post("/api/emcee", { action: "next" }, { "X-Emcee-Token": EMCEE }),
    post("/api/emcee", { action: "next" }, { "X-Emcee-Token": EMCEE }),
  ]);
  const codes = [a.s, b.s].sort();
  assert.deepStrictEqual(codes, [200, 429], "one next accepted, one debounced: " + codes);
  const after = (await get("/api/state")).j;
  // moved at most one step from mid
  const steps = (after.currentHeat - mid) + (after.awards && !midA ? 0 : 0);
  // If mid was a heat with a break after it, awards would be set and currentHeat unchanged — still one step.
  const moved = after.currentHeat !== mid || !!after.awards !== !!midA;
  assert.ok(moved, "one of the two taps moved the floor");
  // A third immediate tap should also 429
  const c = await post("/api/emcee", { action: "next" }, { "X-Emcee-Token": EMCEE });
  assert.strictEqual(c.s, 429);
  const after2 = (await get("/api/state")).j;
  assert.strictEqual(after2.currentHeat, after.currentHeat);
  ok("double-tap guard: a second next within 1s is ignored");

  await post("/api/control", { pin: PIN, heat: heat0 });
  ac.abort();
  console.log("ALL EMCEE HTTP CHECKS PASSED");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
