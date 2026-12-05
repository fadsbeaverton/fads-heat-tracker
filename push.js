// Web Push subscriptions + sender. Keys come from env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT); never stored in the repo.
// Subscriptions live in push.json next to state.json. On a free Render instance that disk is wiped on sleep/redeploy;
// open pages quietly re-register their subscription when they next load.
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "push.json");
let webpush = null;
try { webpush = require("web-push"); } catch {}

const publicKey = String(process.env.VAPID_PUBLIC_KEY || "").trim();
const privateKey = String(process.env.VAPID_PRIVATE_KEY || "").trim();
const subject = String(process.env.VAPID_SUBJECT || "").trim() || "https://fads-heat-tracker.onrender.com";
const enabled = !!(webpush && publicKey && privateKey);
if (enabled) { try { webpush.setVapidDetails(subject, publicKey, privateKey); } catch (e) { console.log("Push disabled: bad VAPID settings"); } }

let subs = {}; // endpoint -> { endpoint, keys:{p256dh,auth}, kind, id, name, url, at, sent:{ "<heat>": ts }, tries:{} }
try { subs = JSON.parse(fs.readFileSync(FILE, "utf8")) || {}; } catch {}
const MAX_SUBS = 3000;
const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(subs)); } catch {} };

function add(rec) {
  const old = subs[rec.endpoint];
  if (!old && Object.keys(subs).length >= MAX_SUBS) return false;
  subs[rec.endpoint] = { ...rec, at: (old && old.at) || Date.now(), sent: (old && old.sent) || {}, tries: (old && old.tries) || {} };
  save();
  return true;
}
const remove = (endpoint) => { if (subs[endpoint]) { delete subs[endpoint]; save(); } };
const all = () => Object.values(subs);
async function send(sub, payload) {
  return webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
}
module.exports = { enabled, publicKey: enabled ? publicKey : "", add, remove, all, save, send, count: () => Object.keys(subs).length };
