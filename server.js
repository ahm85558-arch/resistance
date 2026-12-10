"use strict";
/* Zero-dependency server: static page + Server-Sent Events + JSON POST actions */
const fs = require("fs");
const path = require("path");
const http = require("http");
const G = require("./game");

const HTML = fs.readFileSync(path.join(__dirname, "index.html"));
const rooms = new Map(); // code -> { R, clients:Set<{res,pid}>, t, last }
const cleanId = s => String(s || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
const cleanCode = s => String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);

function genCode() {
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  for (;;) { let c = ""; for (let i = 0; i < 4; i++) c += L[Math.floor(Math.random() * L.length)]; if (!rooms.has(c)) return c; }
}
function online(room) { const s = new Set(); room.clients.forEach(c => s.add(c.pid)); return s; }
function broadcast(room) {
  const on = online(room);
  room.clients.forEach(c => {
    try { c.res.write("data: " + JSON.stringify(G.view(room.R, c.pid, on)) + "\n\n"); } catch (e) {}
  });
}
function changed(room) { room.R.ver++; room.last = Date.now(); broadcast(room); schedule(room); }
function schedule(room) {
  clearTimeout(room.t);
  const R = room.R;
  if (R.status !== "play") return;
  const bots = G.pending(R).filter(x => x.p && x.p.bot);
  if (!bots.length) return;
  const ph = R.g.phase;
  const delay = ph === "vote" || ph === "mission" ? 1100 : ph === "propose" || ph === "assassin" ? 1900 : 1400;
  room.t = setTimeout(() => { if (G.botStep(R, false)) changed(room); }, delay);
}

function handle(m) {
  const pid = cleanId(m.pid);
  if (!pid) return { ok: false, err: "معرّف غير صالح" };
  if (m.a === "create") {
    const code = genCode();
    const room = { R: G.newRoom(code, pid), clients: new Set(), t: null, last: Date.now() };
    rooms.set(code, room);
    G.addPlayer(room.R, pid, m.name, false);
    const nb = Math.max(0, Math.min(9, +m.bots || 0));
    for (let i = 0; i < nb; i++) G.addBot(room.R);
    if (m.settings) applySettings(room.R, m.settings);
    if (m.solo) { const e = G.startGame(room.R); if (e) return { ok: false, err: e }; }
    changed(room);
    return { ok: true, code };
  }
  const room = rooms.get(cleanCode(m.code));
  if (!room) return { ok: false, err: "ما لقيت غرفة بهذا الكود" };
  const R = room.R, host = R.hostId === pid, me = R.players.find(p => p.id === pid);
  let did = false, err = null;
  switch (m.a) {
    case "join":
      if (me) { if (m.name && !me.bot) me.name = G.cleanName(m.name); did = true; break; }
      if (R.status !== "lobby") return { ok: false, err: "اللعبة بدأت، ما تقدر تدخل الحين" };
      if (R.players.length >= 10) return { ok: false, err: "الغرفة مليانة (١٠ لاعبين)" };
      did = G.addPlayer(R, pid, m.name, false); break;
    case "addbot": did = host && G.addBot(R); break;
    case "kick":
      if (host && R.status === "lobby" && m.id !== pid) { const n = R.players.length; R.players = R.players.filter(p => p.id !== m.id); did = R.players.length !== n; }
      break;
    case "leave":
      if (R.status === "lobby" && me && !host) { R.players = R.players.filter(p => p.id !== pid); did = true; }
      break;
    case "settings": if (host && R.status === "lobby") { applySettings(R, m.settings || {}); did = true; } break;
    case "start": if (host && R.status === "lobby") { err = G.startGame(R); did = !err; } break;
    case "again":
      if (host && R.status === "over") { R.g = null; R.status = "lobby"; R.players.forEach(p => { p.role = null; p.spy = false; }); err = G.startGame(R); did = true; }
      break;
    case "lobby":
      if (host && R.status === "over") { R.g = null; R.status = "lobby"; R.players.forEach(p => { p.role = null; p.spy = false; }); did = true; }
      break;
    case "tobot": {
      const t = R.players.find(p => p.id === m.id);
      if (host && t && !t.bot && t.id !== pid && !online(room).has(t.id)) { t.bot = true; t.name = t.name + " (بوت)"; did = true; }
      break;
    }
    case "force": if (host && R.status === "play") did = G.botStep(R, true); break;
    case "chat": {
      const text = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 220);
      if (me && text) { G.say(R, me, text); did = true; }
      break;
    }
    case "propose": did = me && R.g && G.propose(R, pid, m.team); break;
    case "vote": did = me && R.g && G.vote(R, pid, !!m.yes); break;
    case "mission": did = me && R.g && G.playMission(R, pid, m.card); break;
    case "deal": did = me && R.g && G.assignPlot(R, pid, m.to); break;
    case "plotact": did = me && R.g && G.plotAct(R, pid, cleanId(m.target), m.card); break;
    case "window": did = me && R.g && G.decideWindow(R, pid, !!m.use, cleanId(m.target)); break;
    case "lady": did = me && R.g && G.ladyPick(R, pid, cleanId(m.target)); break;
    case "assassin": did = me && R.g && G.assassinate(R, pid, cleanId(m.target)); break;
    default: return { ok: false, err: "طلب غير معروف" };
  }
  if (did) changed(room);
  if (err) return { ok: false, err, code: R.code };
  return { ok: true, code: R.code };
}
function applySettings(R, s) {
  const st = R.settings;
  if (s.theme === "res" || s.theme === "avalon") st.theme = s.theme;
  if (["easy", "normal", "hard"].includes(s.bot)) st.bot = s.bot;
  ["cmd", "bg", "fcmd", "deep", "blind", "lady", "plot"].forEach(k => { if (typeof s[k] === "boolean") st[k] = s[k]; });
  if (!st.cmd) { st.bg = false; st.fcmd = false; }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const u = url.pathname;
  if (req.method === "GET" && (u === "/" || u === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
    return res.end(HTML);
  }
  if (u === "/health") { res.writeHead(200); return res.end("ok"); }
  if (req.method === "GET" && u === "/events") {
    const room = rooms.get(cleanCode(url.searchParams.get("code")));
    const pid = cleanId(url.searchParams.get("pid"));
    if (!room || !pid) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write("retry: 2000\n\n");
    const c = { res, pid };
    room.clients.add(c);
    broadcast(room);
    const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) {} }, 20000);
    req.on("close", () => { clearInterval(ping); room.clients.delete(c); broadcast(room); });
    return;
  }
  if (req.method === "POST" && u === "/api") {
    let body = "";
    req.on("data", d => { body += d; if (body.length > 20000) req.destroy(); });
    req.on("end", () => {
      let out;
      try { out = handle(JSON.parse(body || "{}")); } catch (e) { console.error(e); out = { ok: false, err: "صار خطأ" }; }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(out));
    });
    return;
  }
  res.writeHead(404); res.end("not found");
});

setInterval(() => {
  const cut = Date.now() - 8 * 3600 * 1000;
  for (const [c, room] of rooms) if (room.last < cut && !room.clients.size) { clearTimeout(room.t); rooms.delete(c); }
}, 30 * 60 * 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Resistance running on " + PORT));
