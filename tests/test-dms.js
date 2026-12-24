// Direct messages API checks. Run against a local test server: TEST_BASE=http://127.0.0.1:18952 node tests/test-dms.js
const assert = require("assert");
const fs = require("fs");
const B = process.env.TEST_BASE || "http://127.0.0.1:18952";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const call = async (method, path, body) => {
  const r = await fetch(B + path, { method, headers: { "Content-Type": "application/json" }, body: body == null ? undefined : JSON.stringify(body) });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d };
};
const inbox = async (me) => (await call("GET", "/api/dms?me=" + encodeURIComponent(me))).d;
const thread = async (me, peer) => (await call("GET", "/api/dms/thread?me=" + encodeURIComponent(me) + "&with=" + encodeURIComponent(peer))).d;
(async () => {
  let r = await call("GET", "/api/dms/people");
  ok(r.status === 200 && Array.isArray(r.d.people) && r.d.people.length > 0, "GET /api/dms/people returns people");
  const names = r.d.people.map((p) => p.name.toLowerCase());
  ok(new Set(names).size === names.length, "people are deduplicated");
  ok(r.d.people.some((p) => p.name === "NWDC Organizers" && p.role === "Organizer"), "people include NWDC Organizers");
  ok(r.d.people.every((p) => "name" in p && "role" in p && "studio" in p && "number" in p), "people have name, role, studio, number");
  const sorted = r.d.people.map((p) => p.name).slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  ok(JSON.stringify(sorted) === JSON.stringify(r.d.people.map((p) => p.name)), "people are sorted by name");
  ok(r.d.people.some((p) => p.role === "Staff") && r.d.people.some((p) => p.role === "Student"), "people include staff and students");

  const A = "Dm Test Kacey " + Date.now(), Bm = "Dm Test Maile " + Date.now();
  r = await call("GET", "/api/dms?me=" + encodeURIComponent(A));
  ok(r.status === 200 && Array.isArray(r.d.conversations) && r.d.conversations.length === 0 && r.d.totalUnread === 0, "empty inbox for a new person");
  r = await call("GET", "/api/dms");
  ok(r.status === 400, "inbox without me is 400");

  // SSE
  const sse = await fetch(B + "/api/stream");
  const reader = sse.body.getReader();
  let buf = "";
  const waitDm = async () => {
    const dec = new TextDecoder();
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      const chunk = await Promise.race([reader.read(), new Promise((res) => setTimeout(() => res(null), 4000))]);
      if (!chunk || chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      const m = buf.match(/event: dm_message\ndata: (.*)\n\n/);
      if (m) { buf = buf.slice(m.index + m[0].length); return JSON.parse(m[1]); }
    }
    return null;
  };

  r = await call("POST", "/api/dms", { from: A, to: Bm, text: "   " });
  ok(r.status === 400, "empty text rejected");
  r = await call("POST", "/api/dms", { from: A, to: "  " + A.toUpperCase() + " ", text: "hi" });
  ok(r.status === 400, "self-DM rejected (case-insensitive)");
  r = await call("POST", "/api/dms", { from: A, to: Bm, text: "x".repeat(1001) });
  ok(r.status === 400, "text over 1000 chars rejected");
  r = await call("POST", "/api/dms", { from: A, text: "hi" });
  ok(r.status === 400, "missing recipient rejected");
  r = await call("POST", "/api/dms", { from: A, to: Bm, text: { a: 1 } });
  ok(r.status === 400, "non-string text rejected");

  r = await call("POST", "/api/dms", { from: A, fromRole: "Staff", to: Bm, text: "Hello Maile <img src=x onerror=alert(1)>" });
  ok(r.status === 200 && r.d.ok && r.d.message && r.d.message.id, "send DM");
  const ev = await waitDm();
  ok(ev && ev.from === A && ev.to === Bm && /Hello Maile/.test(ev.text), "SSE dm_message broadcast");
  ok(r.d.message.text === "Hello Maile <img src=x onerror=alert(1)>", "XSS payload stored as plain text");

  let ib = await inbox(Bm);
  ok(ib.conversations.length === 1 && ib.conversations[0].peer === A && ib.conversations[0].unreadCount === 1 && ib.totalUnread === 1, "recipient sees conversation with 1 unread");
  ok(ib.conversations[0].lastMessage === "Hello Maile <img src=x onerror=alert(1)>", "last message shown");
  let ia = await inbox(A);
  ok(ia.conversations.length === 1 && ia.conversations[0].peer === Bm && ia.conversations[0].unreadCount === 0 && ia.conversations[0].lastFromMe === true, "sender sees conversation, no unread");

  // case-insensitive key
  ib = await inbox("  " + Bm.toUpperCase() + "  ");
  ok(ib.conversations.length === 1 && ib.totalUnread === 1, "names match case-insensitively and trimmed");

  let th = await thread(Bm, A);
  ok(th.messages.length === 1 && th.messages[0].from === A && th.messages[0].to === Bm && th.peer && th.peer.name === A, "thread retrieval");
  ib = await inbox(Bm);
  ok(ib.totalUnread === 1, "reading thread does not mark read by itself");

  r = await call("POST", "/api/dms", { from: Bm, to: A.toLowerCase(), text: "Hi Kacey!" });
  ok(r.status === 200, "reply sent");
  th = await thread(A, Bm);
  ok(th.messages.length === 2 && th.messages[0].text.startsWith("Hello") && th.messages[1].text === "Hi Kacey!", "thread oldest first, both directions");
  ia = await inbox(A);
  ok(ia.totalUnread === 1 && ia.conversations[0].unreadCount === 1, "sender now has 1 unread reply");

  r = await call("POST", "/api/dms/read", { me: A, with: Bm });
  ok(r.status === 200 && r.d.marked === 1 && r.d.totalUnread === 0, "mark read");
  ia = await inbox(A);
  ok(ia.totalUnread === 0 && ia.conversations[0].unreadCount === 0, "unread cleared after read");
  r = await call("POST", "/api/dms/read", { me: A });
  ok(r.status === 400, "read without peer is 400");
  ib = await inbox(Bm);
  ok(ib.totalUnread === 1, "marking read only affects the reader's own messages");

  // newest first ordering
  const C = "Dm Test Third " + Date.now();
  await call("POST", "/api/dms", { from: C, to: A, text: "Newer message" });
  ia = await inbox(A);
  ok(ia.conversations.length === 2 && ia.conversations[0].peer === C && ia.totalUnread === 1, "conversations sorted newest first");

  if (process.env.DMS_FILE) {
    await new Promise((res) => setTimeout(res, 200));
    const saved = JSON.parse(fs.readFileSync(process.env.DMS_FILE, "utf8"));
    ok(Array.isArray(saved.messages) && saved.messages.some((m) => m.text === "Hi Kacey!" && m.read === true), "dms.json persisted with read state");
  }
  const gi = fs.readFileSync(require("path").join(__dirname, "..", ".gitignore"), "utf8");
  ok(/^dms\.json$/m.test(gi), "dms.json is gitignored");
  const html = fs.readFileSync(require("path").join(__dirname, "..", "public", "simple-staff.html"), "utf8");
  ok(/esc\(m\.text\)/.test(html) && /esc\(c\.peer\)/.test(html) && /esc\(p\.name\)/.test(html), "Staff page escapes DM text and names");

  // Planning Center style staff chat (approved Dec 23, 2026)
  ok(/id="suDmSearchBtn"/.test(html) && /id="suDmNewBtn"/.test(html), "Chat title row has search and pencil icons");
  ok(/#suDmFab\{display:none!important\}/.test(html), "floating pencil button is hidden");
  ok(html.includes(`data-dmfilter="' + id + '"`) && html.includes(`btn("unread", "Unread"`) && html.includes(`btn("messages", "Messages"`) && html.includes(`btn("all", "All"`), "Messages has All, Unread, Messages filters");
  ok(/class="pc-cnt"/.test(html) && !/dm-udot/.test(html.slice(html.indexOf("function dmConvRow"), html.indexOf("function dmPersonRow"))), "conversation rows use an unread-count bubble, not the dot");
  ok(/dmRolePill\(c\.peerRole\)/.test(html) && /return "Competitor";/.test(html), "conversation rows show a role label, students as Competitor");
  ok(!/dmTag\(c\.peerRole/.test(html), "studio tag removed from conversation rows");
  ok(/<h2>New message<\/h2>/.test(html) && /class="pc-to">To</.test(html) && /function renderDmNew/.test(html), "pencil opens a full New message screen");
  ok(/function renderDmSearch/.test(html) && /<div class="dm-sect">Messages<\/div>/.test(html) && /dmMark\(/.test(html), "search icon opens a separate search screen with highlighted matches");
  ok(/<small>DM<\/small>/.test(html), "DM thread header shows DM under the name");
  ok(/This is the beginning of your conversation/.test(html), "DM thread ends with the beginning-of-conversation note");
  ok(/b\.createdAt \|\| 0\) - \(a\.createdAt \|\| 0\)/.test(html), "DM thread stays newest first");
  ok(/#suDmText is intentionally excluded/.test(html), "DM composer keyboard handling unchanged");

  console.log(n + " dm checks passed");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
