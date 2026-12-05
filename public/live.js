// Shared live connection: SSE with auto-reconnect + polling backup for phones that sleep.
window.Live = (function () {
  let es, handlers = [], statusFns = [], last = null;
  function emit(s) { if (last && s.version < last.version && s.updatedAt < last.updatedAt) return; last = s; handlers.forEach((f) => f(s)); }
  function status(st) { statusFns.forEach((f) => f(st)); }
  function connect() {
    if (es) es.close();
    status("re");
    es = new EventSource("/api/stream");
    es.addEventListener("open", () => status("on"));
    es.addEventListener("state", (e) => { status("on"); emit(JSON.parse(e.data)); });
    es.onerror = () => status(navigator.onLine ? "re" : "off");
  }
  async function poll() { try { const r = await fetch("/api/state", { cache: "no-store" }); if (r.ok) emit(await r.json()); } catch {} }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { poll(); if (!es || es.readyState === 2) connect(); } });
  window.addEventListener("online", connect);
  setInterval(() => { if (!es || es.readyState !== 1) poll(); }, 10000);
  return { start() { connect(); poll(); }, onState(f) { handlers.push(f); }, onStatus(f) { statusFns.push(f); }, get state() { return last; } };
})();
function setLiveBadge(el, st) { el.className = "live " + st; el.querySelector("span").textContent = st === "on" ? "Live" : st === "re" ? "Reconnecting…" : "Offline"; }
// Sticky header: optional comp.header, otherwise the part after the last " - " in the event name
// (so "Fred Astaire Oregon - Trophy Ball" reads "Trophy Ball"), otherwise the name.
function eventLabel(d) {
  const c = (d && d.comp) || {};
  const custom = String(c.header || "").trim();
  if (custom) return custom;
  const n = String(c.name || "").trim();
  const i = n.lastIndexOf(" - ");
  return (i >= 0 ? n.slice(i + 3).trim() : n) || "Heat Tracker";
}

// Login codes: ignore spaces, dashes, and phone smart punctuation; compare case-insensitively.
function normCode(c) {
  return String(c == null ? "" : c)
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u0027\u201C\u201D\u201E\u201F\u2033\u0022]/g, "")
    .replace(/[\s\-_.:·•\u00A0\u2000-\u200B\u202F\u205F\u3000\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "")
    .toUpperCase();
}
async function fetchMe(code, tries) {
  code = normCode(code);
  if (!code) return { kind: "empty", code };
  let last = null;
  const n = tries == null ? 5 : tries;
  for (let i = 0; i < n; i++) {
    const r = await fetch("/api/me?code=" + encodeURIComponent(code), { cache: "no-store" }).catch(() => null);
    last = r;
    if (r && r.ok) return { kind: "ok", res: r, code };
    if (r && (r.status === 404 || r.status === 429)) return { kind: r.status === 429 ? "rate" : "bad", res: r, code };
    if (i < n - 1) await new Promise((ok) => setTimeout(ok, 800 * (i + 1))); // free instances can take a bit to wake
  }
  return { kind: last ? "down" : "offline", res: last, code };
}
