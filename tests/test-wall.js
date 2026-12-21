// Comp Wall API checks. Run against a local test server: TEST_BASE=http://127.0.0.1:18978 STAFF_PIN=4455 node tests/test-wall.js
const assert = require("assert");
const B = process.env.TEST_BASE || "http://127.0.0.1:18952";
const PIN = process.env.STAFF_PIN || "4455";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const call = async (method, path, body, headers) => {
  const r = await fetch(B + path, { method, headers: { "Content-Type": "application/json", ...(headers || {}) }, body: body == null ? undefined : JSON.stringify(body) });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d };
};
const wall = async () => (await call("GET", "/api/wall")).d.posts;
(async () => {
  let r = await call("GET", "/api/wall");
  ok(r.status === 200 && Array.isArray(r.d.posts), "GET /api/wall returns posts array");

  // SSE wall event
  const sse = await fetch(B + "/api/stream");
  const reader = sse.body.getReader();
  let buf = "";
  const sawWall = (async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      const { value, done } = await reader.read(); if (done) break;
      buf += Buffer.from(value).toString();
      if (/event: wall\ndata: /.test(buf)) return true;
    }
    return false;
  })();

  r = await call("POST", "/api/wall", { author: "Kacey Bicking", role: "Staff", studio: "Beaverton", text: "Hello wall <b>test</b>" });
  ok(r.status === 200 && r.d.post && r.d.post.id, "POST creates a post");
  const p1 = r.d.post;
  ok(p1.author === "Kacey Bicking" && p1.role === "Staff" && p1.studio === "Beaverton" && p1.kind === "post" && p1.pinned === false && typeof p1.ts === "number" && Array.isArray(p1.replies) && p1.reactions && typeof p1.reactions === "object", "post has the expected shape");
  ok(p1.text === "Hello wall <b>test</b>", "text stored as-is (escaped on render)");
  ok(await sawWall, "post broadcasts a live wall SSE event");
  try { await reader.cancel(); } catch {}

  r = await call("POST", "/api/wall", { author: "A", text: "   " });
  ok(r.status === 400, "empty text rejected");
  r = await call("POST", "/api/wall", { author: "", text: "hi" });
  ok(r.status === 400, "empty author rejected");
  r = await call("POST", "/api/wall", { author: "A", text: "x".repeat(601) });
  ok(r.status === 400, "text over 600 chars rejected");
  r = await call("POST", "/api/wall", { author: "a".repeat(81), text: "hi" });
  ok(r.status === 400, "author over 80 chars rejected");

  // announcements need the admin PIN; without it they become normal posts
  r = await call("POST", "/api/wall", { author: "Sneaky", text: "fake announcement", kind: "announcement", pinned: true });
  ok(r.status === 200 && r.d.post.kind === "post" && r.d.post.pinned === false, "announcement without PIN forced to normal post");
  r = await call("POST", "/api/wall", { author: "Sneaky", text: "wrong pin", kind: "announcement", pin: "0000" });
  ok(r.status === 200 && r.d.post.kind === "post" && r.d.post.pinned === false, "announcement with wrong PIN forced to normal post");
  r = await call("POST", "/api/wall", { author: "NWDC Organizers", text: "Ballroom B doors open at 9:30 AM", kind: "announcement", pinned: true, pin: PIN });
  ok(r.status === 200 && r.d.post.kind === "announcement" && r.d.post.pinned === true && r.d.post.role === "Organizer", "announcement with PIN is pinned");
  const ann = r.d.post;
  await new Promise((res) => setTimeout(res, 5));
  r = await call("POST", "/api/wall", { author: "Maile Crowder", role: "Staff", text: "Newest post" });
  const p2 = r.d.post;
  let posts = await wall();
  ok(posts[0].id === ann.id, "pinned posts sort first");
  ok(posts[1].id === p2.id, "then newest first");

  // replies
  r = await call("POST", "/api/wall/" + p1.id + "/reply", { author: "Maile Crowder", role: "Staff", text: "Reply one" });
  ok(r.status === 200 && r.d.reply && r.d.reply.text === "Reply one", "reply added");
  r = await call("POST", "/api/wall/" + p1.id + "/reply", { author: "Maile", text: "" });
  ok(r.status === 400, "empty reply rejected");
  r = await call("POST", "/api/wall/" + p1.id + "/reply", { author: "Maile", text: "y".repeat(401) });
  ok(r.status === 400, "reply over 400 chars rejected");
  r = await call("POST", "/api/wall/nope123/reply", { author: "Maile", text: "x" });
  ok(r.status === 404, "reply to missing post is 404");
  posts = await wall();
  ok(posts.find((x) => x.id === p1.id).replies.length === 1, "reply stored on the post");

  // reactions
  r = await call("POST", "/api/wall/" + p1.id + "/react", { author: "Kacey Bicking", emoji: "👏" });
  ok(r.status === 200 && r.d.on === true && r.d.post.reactions["👏"].includes("Kacey Bicking"), "reaction on");
  r = await call("POST", "/api/wall/" + p1.id + "/react", { author: "Kacey Bicking", emoji: "👏" });
  ok(r.status === 200 && r.d.on === false && !r.d.post.reactions["👏"], "reaction toggles off");
  r = await call("POST", "/api/wall/" + p1.id + "/react", { author: "Kacey Bicking", emoji: "❤️" });
  ok(r.status === 200 && r.d.on === true, "heart reaction accepted");
  r = await call("POST", "/api/wall/" + p1.id + "/react", { author: "Kacey Bicking", emoji: "🔥" });
  ok(r.status === 200 && r.d.on === true, "fire reaction accepted");
  r = await call("POST", "/api/wall/" + p1.id + "/react", { author: "Kacey Bicking", emoji: "💩" });
  ok(r.status === 400, "non-whitelisted reaction rejected");

  // XSS payloads are stored verbatim; the Staff page escapes them with esc()
  r = await call("POST", "/api/wall", { author: "<img src=x onerror=alert(1)>", text: "<script>alert(1)<\/script>" });
  ok(r.status === 200, "html-looking content accepted as plain text");
  const fs = require("fs"), path = require("path");
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "simple-staff.html"), "utf8");
  ok(/esc\(x\.text\)/.test(html) && /esc\(x\.author\)/.test(html) && /esc\(y\.text\)/.test(html) && /esc\(y\.author\)/.test(html), "Staff page escapes wall authors and text with esc()");

  // delete
  r = await call("DELETE", "/api/wall/" + p2.id, { author: "Someone Else" });
  ok(r.status === 403, "other people cannot delete your post");
  r = await call("DELETE", "/api/wall/" + p2.id, { author: "Maile Crowder" });
  ok(r.status === 200, "author can delete own post");
  r = await call("DELETE", "/api/wall/" + ann.id, {}, { "x-staff-pin": PIN });
  ok(r.status === 200, "admin PIN can delete any post");
  r = await call("DELETE", "/api/wall/" + p2.id, { author: "Maile Crowder" });
  ok(r.status === 404, "deleting a missing post is 404");
  posts = await wall();
  ok(!posts.some((x) => x.id === p2.id || x.id === ann.id), "deleted posts are gone");

  // persistence file lives next to state.json
  if (process.env.WALL_FILE) {
    await new Promise((res) => setTimeout(res, 150));
    const saved = JSON.parse(fs.readFileSync(process.env.WALL_FILE, "utf8"));
    ok(Array.isArray(saved.posts) && saved.posts.length === posts.length, "wall.json persisted next to state.json");
  }

  console.log(n + " wall checks passed");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
