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


  // ---- photo posts ----
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
  const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4, 0), Buffer.from("WEBP"), Buffer.alloc(32, 3)]);
  const durl = (mime, buf) => "data:" + mime + ";base64," + buf.toString("base64");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", role: "Staff", text: "Photo post", photo: durl("image/jpeg", JPEG) });
  ok(r.status === 200 && r.d.post && /^\/api\/wall\/photo\/[A-Za-z0-9_-]+\.jpg$/.test(r.d.post.photoUrl || ""), "text + JPEG photo post returns photoUrl");
  const ph1 = r.d.post;
  let g = await fetch(B + ph1.photoUrl);
  let gb = Buffer.from(await g.arrayBuffer());
  ok(g.status === 200 && g.headers.get("content-type") === "image/jpeg" && gb.equals(JPEG), "GET photo serves the JPEG with image/jpeg");
  ok(g.headers.get("x-content-type-options") === "nosniff" && /max-age=86400/.test(g.headers.get("cache-control") || ""), "photo response has nosniff and cache headers");
  posts = await wall();
  ok(posts.find((x) => x.id === ph1.id).photoUrl === ph1.photoUrl, "GET /api/wall includes photoUrl");

  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "", photo: durl("image/png", PNG) });
  ok(r.status === 200 && /\.png$/.test(r.d.post.photoUrl || "") && r.d.post.text === "", "photo-only PNG post succeeds");
  const ph2 = r.d.post;
  g = await fetch(B + ph2.photoUrl);
  ok(g.status === 200 && g.headers.get("content-type") === "image/png", "GET photo serves the PNG with image/png");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "webp", photo: durl("image/webp", WEBP) });
  ok(r.status === 200 && /\.webp$/.test(r.d.post.photoUrl || ""), "WebP photo accepted");
  g = await fetch(B + r.d.post.photoUrl);
  ok(g.status === 200 && g.headers.get("content-type") === "image/webp", "GET photo serves WebP with image/webp");

  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "" });
  ok(r.status === 400, "empty text without photo still rejected");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "fake", photo: durl("image/jpeg", Buffer.from("<svg onload=alert(1)></svg>")) });
  ok(r.status === 400 && /JPEG, PNG, or WebP/.test(r.d.error || ""), "fake image bytes rejected with 400");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "gif", photo: durl("image/gif", JPEG) });
  ok(r.status === 400, "unsupported declared type rejected");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "bad", photo: "not a data url" });
  ok(r.status === 400, "non data-URL photo rejected");
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2 * 1024 * 1024 + 10, 7)]);
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "big", photo: durl("image/jpeg", big) });
  ok(r.status === 400 && /too large/.test(r.d.error || ""), "photo over 2 MB rejected with 400");
  const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3 * 1024 * 1024, 7)]);
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "huge", photo: durl("image/jpeg", huge) });
  ok(r.status === 400, "oversized request body rejected with 400");
  r = await call("POST", "/api/wall", { author: "Kacey Bicking", text: "still up" });
  ok(r.status === 200, "server still answers after oversized upload");

  for (const bad of ["..%2F..%2Fserver.js", "%2e%2e%2fwall.json", "nope.jpg", "abc.exe", "abc.jpg%00.png"]) {
    g = await fetch(B + "/api/wall/photo/" + bad);
    ok(g.status === 404 || g.status === 400, "photo path " + bad + " is rejected (" + g.status + ")");
  }
  g = await fetch(B + "/api/wall/photo/nonexistent.jpg");
  ok(g.status === 404, "missing photo is 404");

  if (process.env.WALL_PHOTOS_DIR) {
    ok(fs.existsSync(path.join(process.env.WALL_PHOTOS_DIR, path.basename(ph1.photoUrl))), "photo file stored in WALL_PHOTOS_DIR");
  }
  r = await call("DELETE", "/api/wall/" + ph1.id, { author: "Kacey Bicking" });
  ok(r.status === 200, "author deletes photo post");
  g = await fetch(B + ph1.photoUrl);
  ok(g.status === 404, "deleted post's photo is gone (404)");
  if (process.env.WALL_PHOTOS_DIR) ok(!fs.existsSync(path.join(process.env.WALL_PHOTOS_DIR, path.basename(ph1.photoUrl))), "photo file removed from disk");
  posts = await wall();
  ok(!posts.some((x) => x.id === ph1.id), "deleted photo post is gone from the feed");
  r = await call("DELETE", "/api/wall/" + ph2.id, { author: "Kacey Bicking" });
  ok(r.status === 200 && (await fetch(B + ph2.photoUrl)).status === 404, "photo-only post delete removes its photo");
  console.log(n + " wall checks passed");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
