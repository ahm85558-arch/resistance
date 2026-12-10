"use strict";
/* The Resistance / Avalon engine — roles, Inquisitor (Lady of the Lake), Plot cards, bots */

const SIZES = { 5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4], 8: [3, 4, 4, 5, 5], 9: [3, 4, 4, 5, 5], 10: [3, 4, 4, 5, 5] };
const SPIES = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 };
const SPY_ROLES = new Set(["spy", "asn", "fcmd", "deep", "blind"]);
const PLOT_COUNTS = { strong: 2, noconf: 1, eye: 3, spot: 1, overheard: 2, openup: 2, establish: 2, take: 1 };
const HELD = new Set(["strong", "noconf", "eye", "spot"]);
const BOTNAMES = ["بوت الثعلب", "بوت الصقر", "بوت الظل", "بوت الذيب", "بوت النمر", "بوت البومة", "بوت العقرب", "بوت الغراب", "بوت الفهد"];

const rand = n => Math.floor(Math.random() * n);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const cleanName = s => String(s || "").replace(/[<>]/g, "").trim().slice(0, 16) || "لاعب";

function newRoom(code, hostId) {
  return {
    code, hostId, status: "lobby", ver: 0, log: [], chat: [], g: null,
    settings: { theme: "res", bot: "normal", cmd: true, bg: false, fcmd: false, deep: false, blind: false, lady: false, plot: false },
    players: []
  };
}
function addPlayer(R, id, name, bot) {
  if (R.players.length >= 10) return false;
  R.players.push({ id, name: cleanName(name), bot: !!bot, role: null, spy: false });
  return true;
}
function addBot(R) {
  if (R.status !== "lobby" || R.players.length >= 10) return false;
  const used = new Set(R.players.map(p => p.name));
  const name = BOTNAMES.find(n => !used.has(n)) || "بوت " + (R.players.length + 1);
  return addPlayer(R, "bot_" + Math.random().toString(36).slice(2, 10), name, true);
}
function log(R, t) { R.log.push(t); if (R.log.length > 80) R.log = R.log.slice(-80); }
function say(R, p, text) { R.chat.push({ id: p.id, name: p.name, text: String(text).slice(0, 220), t: Date.now() }); if (R.chat.length > 80) R.chat = R.chat.slice(-80); }
const P = (R, id) => R.players.find(p => p.id === id);
const idx = (R, id) => R.players.findIndex(p => p.id === id);
const nm = (R, id) => (P(R, id) || {}).name || "؟";
const loyal = p => (p.spy ? "spy" : "res");

/* ---------------- start ---------------- */
function startGame(R) {
  const n = R.players.length, s = R.settings;
  if (n < 5) return "تحتاجون ٥ لاعبين على الأقل (تقدر تضيف بوتات)";
  if (n > 10) return "الحد الأعلى ١٠ لاعبين";
  if ((s.bg || s.fcmd) && !s.cmd) return "الحارس والزعيم المزيّف يحتاجون دور الزعيم";
  const k = SPIES[n];
  const spyRoles = [];
  if (s.cmd) spyRoles.push("asn");
  if (s.fcmd) spyRoles.push("fcmd");
  if (s.deep) spyRoles.push("deep");
  if (s.blind) spyRoles.push("blind");
  if (spyRoles.length > k) return `الجواسيس ${k} بس مع ${n} لاعبين، قلّل أدوارهم الخاصة`;
  while (spyRoles.length < k) spyRoles.push("spy");
  const resRoles = [];
  if (s.cmd) resRoles.push("cmd");
  if (s.bg) resRoles.push("bg");
  while (resRoles.length < n - k) resRoles.push("res");
  const roles = shuffle(spyRoles.concat(resRoles));
  R.players.forEach((p, i) => { p.role = roles[i]; p.spy = SPY_ROLES.has(roles[i]); });
  const leader = rand(n);
  const g = R.g = {
    leader, mission: 0, results: [], track: 0, phase: "propose", team: [], votes: {}, mcards: {},
    lastVote: null, lastMission: null, history: [], votesLog: [], kn: {}, watch: {}, window: null,
    spotlight: null, seen: {}, winner: null, reason: "", assassinPick: null, n,
    lady: s.lady ? { holder: R.players[(leader - 1 + n) % n].id, used: [R.players[(leader - 1 + n) % n].id], last: null } : null,
    plot: s.plot ? { deck: buildDeck(), discard: [], hands: {}, drawn: [], queue: [], act: null } : null
  };
  R.players.forEach(p => { g.kn[p.id] = []; if (g.plot) g.plot.hands[p.id] = []; });
  // role vision
  R.players.forEach(v => {
    R.players.forEach(t => {
      if (t.id === v.id) return;
      if (v.spy && v.role !== "blind" && t.spy && t.role !== "blind") learn(R, v.id, t.id, "spy", "role");
      if (v.role === "cmd" && t.spy && t.role !== "deep") learn(R, v.id, t.id, "spy", "role");
      if (v.role === "bg" && (t.role === "cmd" || t.role === "fcmd")) learn(R, v.id, t.id, "cmd?", "role");
    });
  });
  R.status = "play";
  R.log = [];
  log(R, "بدأت اللعبة — " + n + " لاعبين، منهم " + k + " " + (s.theme === "avalon" ? "من أتباع موردريد" : "جواسيس"));
  startProposal(R);
  return null;
}
function buildDeck() { const d = []; for (const k in PLOT_COUNTS) for (let i = 0; i < PLOT_COUNTS[k]; i++) d.push(k); return shuffle(d); }
function learn(R, viewer, target, what, src) {
  const L = R.g.kn[viewer]; if (!L) return;
  const ex = L.find(e => e.id === target);
  if (ex) { if (ex.what === "cmd?" && what !== "cmd?") { ex.what = what; ex.src = src; } else if (what !== "cmd?") { ex.what = what; ex.src = src; } return; }
  L.push({ id: target, what, src });
}
function publicLearn(R, target, what, src) { R.players.forEach(p => { if (p.id !== target) learn(R, p.id, target, what, src); }); }
const leaderId = R => R.players[R.g.leader].id;
const need = R => SIZES[R.g.n][R.g.mission];
const twoFail = (R, m) => R.g.n >= 7 && (m == null ? R.g.mission : m) === 3;

/* ---------------- round flow ---------------- */
function startProposal(R) {
  const g = R.g;
  g.team = []; g.votes = {}; g.mcards = {}; g.watch = {}; g.window = null; g.spotlight = null;
  if (g.plot) {
    const elig = holders(R, "strong").filter(id => id !== leaderId(R));
    if (elig.length) return openWindow(R, "strong", elig);
    return dealPlot(R);
  }
  g.phase = "propose";
}
function holders(R, card) { const h = R.g.plot.hands; return R.players.filter(p => (h[p.id] || []).includes(card)).map(p => p.id); }
function useCard(R, id, card) { const h = R.g.plot.hands[id]; const i = h.indexOf(card); if (i >= 0) { h.splice(i, 1); R.g.plot.discard.push(card); } }
function draw(R) {
  const pl = R.g.plot;
  if (!pl.deck.length) { pl.deck = shuffle(pl.discard); pl.discard = []; }
  return pl.deck.pop();
}
function dealPlot(R) {
  const g = R.g, n = g.n;
  const cnt = n <= 6 ? 1 : n <= 8 ? 2 : 3;
  g.plot.drawn = [];
  for (let i = 0; i < cnt; i++) { const c = draw(R); if (c) g.plot.drawn.push(c); }
  g.phase = g.plot.drawn.length ? "deal" : "propose";
}
function assignPlot(R, pid, to) {
  const g = R.g;
  if (g.phase !== "deal" || pid !== leaderId(R)) return false;
  if (!Array.isArray(to) || to.length !== g.plot.drawn.length) return false;
  if (to.some(id => !P(R, id) || id === pid)) return false;
  g.plot.drawn.forEach((card, i) => {
    if (HELD.has(card)) { g.plot.hands[to[i]].push(card); }
    else g.plot.queue.push({ card, to: to[i] });
    log(R, nm(R, pid) + " أعطى " + nm(R, to[i]) + " بطاقة «" + PLOT_NAME[card] + "»");
  });
  g.plot.drawn = [];
  processQueue(R);
  return true;
}
const PLOT_NAME = { strong: "القائد القوي", noconf: "لا ثقة", eye: "عين عليك", spot: "تحت الأضواء", overheard: "محادثة مسموعة", openup: "افتح قلبك", establish: "بناء الثقة", take: "تحمّل المسؤولية" };
function processQueue(R) {
  const g = R.g, pl = g.plot;
  while (pl.queue.length) {
    const it = pl.queue[0];
    if (it.card === "establish") {
      learn(R, it.to, leaderId(R), loyal(R.players[g.leader]), "plot");
      log(R, nm(R, leaderId(R)) + " كشف ولاءه لـ " + nm(R, it.to) + " (بناء الثقة)");
      pl.discard.push(pl.queue.shift().card); continue;
    }
    if (it.card === "take" && !R.players.some(p => p.id !== it.to && pl.hands[p.id].length)) {
      pl.discard.push(pl.queue.shift().card); continue;
    }
    pl.act = it; g.phase = "plotAct"; return;
  }
  pl.act = null;
  g.phase = "propose";
}
function neighbors(R, id) { const n = R.g.n, i = idx(R, id); return [R.players[(i + 1) % n].id, R.players[(i - 1 + n) % n].id]; }
function plotAct(R, pid, target, card) {
  const g = R.g, pl = g.plot;
  if (g.phase !== "plotAct" || !pl.act || pl.act.to !== pid) return false;
  const t = P(R, target); if (!t || target === pid) return false;
  const c = pl.act.card;
  if (c === "overheard") {
    if (!neighbors(R, pid).includes(target)) return false;
    learn(R, pid, target, loyal(t), "plot");
    log(R, nm(R, pid) + " تنصّت على " + t.name + " (محادثة مسموعة)");
  } else if (c === "openup") {
    learn(R, target, pid, loyal(P(R, pid)), "plot");
    log(R, nm(R, pid) + " كشف ولاءه لـ " + t.name + " (افتح قلبك)");
  } else if (c === "take") {
    const h = pl.hands[target]; if (!h.length) return false;
    const k = h.includes(card) ? card : h[0];
    h.splice(h.indexOf(k), 1); pl.hands[pid].push(k);
    log(R, nm(R, pid) + " أخذ «" + PLOT_NAME[k] + "» من " + t.name);
  } else return false;
  pl.discard.push(pl.queue.shift().card);
  processQueue(R);
  return true;
}
function propose(R, pid, team) {
  const g = R.g;
  if (g.phase !== "propose" || pid !== leaderId(R) || !Array.isArray(team)) return false;
  const set = [...new Set(team)];
  if (set.length !== need(R) || set.some(id => !P(R, id))) return false;
  g.team = R.players.map(p => p.id).filter(id => set.includes(id));
  g.votes = {};
  g.phase = "vote";
  log(R, nm(R, pid) + " اقترح: " + g.team.map(id => nm(R, id)).join("، "));
  return true;
}
function vote(R, pid, yes) {
  const g = R.g;
  if (g.phase !== "vote" || !P(R, pid) || g.votes[pid] !== undefined) return false;
  g.votes[pid] = !!yes;
  if (R.players.every(p => g.votes[p.id] !== undefined)) resolveVote(R);
  return true;
}
function resolveVote(R) {
  const g = R.g;
  const yes = R.players.filter(p => g.votes[p.id]).length;
  const approved = yes > g.n / 2;
  g.lastVote = { leader: leaderId(R), team: g.team.slice(), votes: { ...g.votes }, approved, mission: g.mission, track: g.track + 1 };
  g.votesLog.push(g.lastVote);
  log(R, approved ? "تمت الموافقة على الفريق (" + yes + " موافق)" : "انرفض الفريق (" + yes + " موافق فقط)");
  if (!approved) return rejected(R);
  if (g.plot) {
    const elig = holders(R, "noconf");
    if (elig.length) return openWindow(R, "noconf", elig);
  }
  toEye(R);
}
function rejected(R) {
  const g = R.g;
  g.track++;
  if (g.track >= 5) return endGame(R, "spy", "خمس فرق انرفضت ورا بعض");
  g.leader = (g.leader + 1) % g.n;
  startProposal(R);
}
function toEye(R) {
  const g = R.g;
  if (g.plot) {
    const elig = holders(R, "eye").filter(id => !g.team.includes(id));
    if (elig.length) return openWindow(R, "eye", elig);
  }
  g.phase = "mission";
}
function playMission(R, pid, card) {
  const g = R.g;
  if (g.phase !== "mission" || !g.team.includes(pid) || g.mcards[pid]) return false;
  const p = P(R, pid);
  if (card !== "S" && card !== "F") return false;
  if (card === "F" && !p.spy) return false;
  g.mcards[pid] = card;
  if (g.team.every(id => g.mcards[id])) {
    if (g.plot) {
      const elig = holders(R, "spot");
      if (elig.length) return openWindow(R, "spot", elig), true;
    }
    resolveMission(R);
  }
  return true;
}
function resolveMission(R) {
  const g = R.g;
  const fails = g.team.filter(id => g.mcards[id] === "F").length;
  const failed = fails >= (twoFail(R) ? 2 : 1);
  Object.keys(g.watch).forEach(w => {
    const t = g.watch[w];
    if (g.mcards[t] === "F") learn(R, w, t, "spy", "eye");
    g.seen[w] = g.seen[w] || [];
    g.seen[w].push({ id: t, card: g.mcards[t], mission: g.mission });
  });
  const rec = { mission: g.mission, ok: !failed, fails, team: g.team.slice(), leader: leaderId(R) };
  g.results.push(rec); g.history.push(rec); g.lastMission = rec;
  log(R, "المهمة " + (g.mission + 1) + (failed ? " فشلت" : " نجحت") + " — بطاقات الفشل: " + fails);
  g.track = 0;
  botChatAfterMission(R, rec);
  const wins = g.results.filter(r => r.ok).length, losses = g.results.length - wins;
  if (losses >= 3) return endGame(R, "spy", "ثلاث مهمات فشلت");
  if (wins >= 3) {
    if (R.settings.cmd) { g.phase = "assassin"; log(R, "ثلاث مهمات نجحت… بس القاتل له فرصة أخيرة"); return; }
    return endGame(R, "res", "ثلاث مهمات نجحت");
  }
  g.mission++;
  if (g.lady && g.results.length >= 2 && g.results.length <= 4) { g.phase = "lady"; return; }
  g.leader = (g.leader + 1) % g.n;
  startProposal(R);
}
function ladyPick(R, pid, target) {
  const g = R.g;
  if (g.phase !== "lady" || g.lady.holder !== pid) return false;
  const t = P(R, target);
  if (!t || target === pid || g.lady.used.includes(target)) return false;
  learn(R, pid, target, loyal(t), "lady");
  g.lady.last = { by: pid, target };
  g.lady.used.push(target); g.lady.holder = target;
  log(R, nm(R, pid) + " فحص ولاء " + t.name);
  botLadyClaim(R, pid, t);
  g.leader = (g.leader + 1) % g.n;
  startProposal(R);
  return true;
}
function assassinate(R, pid, target) {
  const g = R.g;
  const p = P(R, pid), t = P(R, target);
  if (g.phase !== "assassin" || !p || p.role !== "asn" || !t || target === pid) return false;
  g.assassinPick = target;
  log(R, p.name + " اغتال " + t.name);
  if (t.role === "cmd") endGame(R, "spy", "القاتل أصاب " + roleName(R, "cmd"));
  else endGame(R, "res", "القاتل أخطأ — " + t.name + " مو " + roleName(R, "cmd"));
  return true;
}
function endGame(R, winner, reason) {
  R.g.winner = winner; R.g.reason = reason; R.g.phase = "over"; R.status = "over";
  log(R, "انتهت اللعبة: " + (winner === "spy" ? teamName(R, "spy") : teamName(R, "res")) + " — " + reason);
}

/* ---------------- plot windows ---------------- */
function openWindow(R, kind, elig) {
  R.g.window = { kind, elig, dec: {} };
  R.g.phase = "window";
}
function decideWindow(R, pid, use, target) {
  const g = R.g, w = g.window;
  if (g.phase !== "window" || !w || !w.elig.includes(pid) || w.dec[pid]) return false;
  if (use) {
    if (w.kind === "eye" && !g.team.includes(target)) return false;
    if (w.kind === "spot" && !g.team.includes(target)) return false;
    w.dec[pid] = { use: true, target: target || null };
  } else w.dec[pid] = { use: false };
  if (w.elig.every(id => w.dec[id])) resolveWindow(R);
  return true;
}
function resolveWindow(R) {
  const g = R.g, w = g.window;
  const n = g.n;
  const order = id => (idx(R, id) - g.leader + n) % n;
  const users = w.elig.filter(id => w.dec[id].use).sort((a, b) => order(a) - order(b));
  g.window = null;
  if (w.kind === "strong") {
    if (users.length) {
      const u = users[0]; useCard(R, u, "strong");
      log(R, nm(R, u) + " استخدم «القائد القوي» وصار القائد");
      g.leader = idx(R, u);
    }
    return dealPlot(R);
  }
  if (w.kind === "noconf") {
    if (users.length) {
      const u = users[0]; useCard(R, u, "noconf");
      log(R, nm(R, u) + " استخدم «لا ثقة» وألغى الموافقة");
      if (g.lastVote) g.lastVote.cancelled = nm(R, u);
      return rejected(R);
    }
    return toEye(R);
  }
  if (w.kind === "eye") {
    users.forEach(u => { useCard(R, u, "eye"); g.watch[u] = w.dec[u].target; log(R, nm(R, u) + " يراقب " + nm(R, w.dec[u].target) + " (عين عليك)"); });
    g.phase = "mission"; return;
  }
  if (w.kind === "spot") {
    if (users.length) {
      const u = users[0], t = w.dec[u].target; useCard(R, u, "spot");
      g.spotlight = { by: u, target: t, card: g.mcards[t], mission: g.mission };
      log(R, nm(R, u) + " كشف بطاقة " + nm(R, t) + ": " + (g.mcards[t] === "F" ? "فشل!" : "نجاح"));
      if (g.mcards[t] === "F") publicLearn(R, t, "spy", "spot");
    }
    return resolveMission(R);
  }
}

/* ---------------- names ---------------- */
const ROLE_NAMES = {
  res: { res: "مقاوم", spy: "جاسوس", cmd: "الزعيم", bg: "الحارس", asn: "القاتل", fcmd: "الزعيم المزيّف", deep: "العميل المتخفّي", blind: "الجاسوس الأعمى" },
  avalon: { res: "خادم وفيّ لآرثر", spy: "تابع لموردريد", cmd: "ميرلين", bg: "بيرسيفال", asn: "القاتل", fcmd: "مورغانا", deep: "موردريد", blind: "أوبيرون" }
};
function roleName(R, r) { return ROLE_NAMES[R.settings.theme === "avalon" ? "avalon" : "res"][r]; }
function teamName(R, side) {
  const av = R.settings.theme === "avalon";
  return side === "spy" ? (av ? "أتباع موردريد" : "الجواسيس") : (av ? "أتباع آرثر" : "المقاومة");
}

/* ---------------- views ---------------- */
function view(R, pid, online) {
  const g = R.g, me = P(R, pid);
  const over = R.status === "over";
  const v = {
    code: R.code, hostId: R.hostId, status: R.status, settings: R.settings, ver: R.ver, me: pid,
    log: R.log.slice(-40), chat: R.chat.slice(-60),
    players: R.players.map(p => ({ id: p.id, name: p.name, bot: p.bot, online: p.bot || !!(online && online.has(p.id)),
      role: over || p.id === pid ? p.role : null, spy: over || p.id === pid ? p.spy : null }))
  };
  if (!g) return v;
  const reveal = g.phase === "assassin";
  if (reveal) v.players.forEach((vp, i) => { const p = R.players[i]; if (p.spy) { vp.spy = true; if (p.role === "asn") vp.role = "asn"; } });
  v.g = {
    n: g.n, leader: leaderId(R), mission: g.mission, sizes: SIZES[g.n], twoFailAt: g.n >= 7 ? 3 : -1,
    results: g.results.map(r => ({ ok: r.ok, fails: r.fails, team: r.team, leader: r.leader })), track: g.track, phase: g.phase,
    team: g.team, voted: Object.keys(g.votes), myVote: g.votes[pid], mcount: Object.keys(g.mcards).length, myCard: g.mcards[pid] || null,
    lastVote: g.lastVote, votesLog: g.votesLog.slice(-40), lastMission: g.lastMission, spotlight: g.spotlight,
    kn: (g.kn[pid] || []).slice(), winner: g.winner, reason: g.reason, assassinPick: g.assassinPick,
    lady: g.lady ? { holder: g.lady.holder, used: g.lady.used, last: g.lady.last } : null,
    window: g.window ? { kind: g.window.kind, elig: g.window.elig, decided: Object.keys(g.window.dec), mine: g.window.dec[pid] || null } : null,
    watch: g.watch[pid] || null, seen: g.seen[pid] || []
  };
  if (g.plot) v.g.plot = { hands: g.plot.hands, drawn: g.plot.drawn, act: g.plot.act, deck: g.plot.deck.length };
  return v;
}

/* ---------------- bots ---------------- */
function knowOf(R, viewer, target) {
  const e = (R.g.kn[viewer] || []).find(x => x.id === target);
  return e ? e.what : null;
}
function publicSusp(R) {
  const g = R.g, s = {};
  R.players.forEach(p => (s[p.id] = 0));
  g.history.forEach(h => {
    if (!h.ok || h.fails) h.team.forEach(id => (s[id] += (h.fails / h.team.length) * 3));
    else h.team.forEach(id => (s[id] -= 0.6));
  });
  g.votesLog.forEach(v => {
    const h = g.history.find(x => x.mission === v.mission && v.approved && !v.cancelled && sameTeam(x.team, v.team));
    if (!h) return;
    R.players.forEach(p => { if (!v.team.includes(p.id) && v.votes[p.id] && h.fails) s[p.id] += 0.35; });
  });
  if (g.spotlight && g.spotlight.card === "F") s[g.spotlight.target] += 50;
  return s;
}
const sameTeam = (a, b) => a.length === b.length && a.every(x => b.includes(x));
function combos(arr, k) {
  const out = [], cur = [];
  (function rec(i) { if (cur.length === k) { out.push(cur.slice()); return; } for (let j = i; j <= arr.length - (k - cur.length); j++) { cur.push(arr[j]); rec(j + 1); cur.pop(); } })(0);
  return out;
}
/* Bayesian view of who the spies are, from this bot's knowledge + mission results */
function infer(R, bot, ignoreRole) {
  const g = R.g, k = SPIES[g.n];
  const worlds = [];
  let total = 0;
  combos(R.players.map(p => p.id), k).forEach(set => {
    const S = new Set(set);
    if (!bot.spy && S.has(bot.id)) return;
    for (const e of g.kn[bot.id] || []) { if (ignoreRole && e.src === "role") continue; if (e.what === "spy" && !S.has(e.id)) return; if (e.what === "res" && S.has(e.id)) return; }
    let w = 1;
    for (const h of g.history) {
      const s = h.team.filter(id => S.has(id)).length;
      if (s < h.fails) return;
      w *= Math.pow(0.3, s - h.fails) * Math.pow(0.7, h.fails);
    }
    if (g.spotlight && g.spotlight.card === "S" && S.has(g.spotlight.target)) w *= 0.3;
    worlds.push({ S, w }); total += w;
  });
  const prob = {};
  R.players.forEach(p => (prob[p.id] = 0));
  worlds.forEach(x => x.S.forEach(id => (prob[id] += x.w / total)));
  const clean = team => worlds.reduce((a, x) => a + (team.some(id => x.S.has(id)) ? 0 : x.w), 0) / total;
  return { prob, clean };
}
function scoreFor(R, bot) {
  const s = publicSusp(R), out = {};
  R.players.forEach(p => {
    const k = knowOf(R, bot.id, p.id);
    out[p.id] = k === "spy" ? 100 : k === "res" ? -100 : s[p.id] + Math.random() * 0.3;
  });
  out[bot.id] = -1000;
  return out;
}
function knownSpies(R, bot) {
  const s = new Set([bot.id]);
  (R.g.kn[bot.id] || []).forEach(e => { if (e.what === "spy") s.add(e.id); });
  return s;
}
const lvl = R => R.settings.bot || "normal";
function botPropose(R, bot) {
  const g = R.g, k = need(R);
  const ids = R.players.map(p => p.id);
  let team;
  if (lvl(R) === "easy") {
    const rest = shuffle(ids.filter(id => id !== bot.id));
    return propose(R, bot.id, [bot.id].concat(rest).slice(0, k));
  }
  if (lvl(R) === "normal" && !bot.spy) {
    const sc = scoreFor(R, bot);
    return propose(R, bot.id, ids.slice().sort((a, b) => sc[a] - sc[b]).slice(0, k));
  }
  if (bot.spy) {
    const sp = knownSpies(R, bot);
    const ps = publicSusp(R);
    const res = ids.filter(id => !sp.has(id)).sort((a, b) => ps[a] - ps[b] + (Math.random() - 0.5));
    team = [bot.id];
    const others = [...sp].filter(id => id !== bot.id);
    if (k >= 4 && twoFail(R) && others.length) team.push(others[rand(others.length)]);
    for (const id of res) if (team.length < k) team.push(id);
  } else {
    const { prob } = infer(R, bot);
    prob[bot.id] = -1;
    if (bot.role === "cmd") { const sp = R.players.filter(p => prob[p.id] > 0.99).map(p => p.id); if (sp.length && Math.random() < 0.3) prob[sp[rand(sp.length)]] = 0.2; }
    team = ids.slice().sort((a, b) => prob[a] - prob[b] + (Math.random() - 0.5) * 0.04).slice(0, k);
  }
  return propose(R, bot.id, team);
}
function botVote(R, bot) {
  const g = R.g;
  if (leaderId(R) === bot.id) return vote(R, bot.id, true);
  if (lvl(R) === "easy") {
    if (!bot.spy && g.team.some(id => knowOf(R, bot.id, id) === "spy")) return vote(R, bot.id, Math.random() < 0.3);
    return vote(R, bot.id, g.track >= 4 ? !bot.spy || Math.random() < 0.5 : Math.random() < 0.65);
  }
  if (lvl(R) === "normal" && !bot.spy) {
    if (g.track >= 4) return vote(R, bot.id, true);
    const sc = scoreFor(R, bot);
    const worst = Math.max(...g.team.filter(id => id !== bot.id).map(id => sc[id]));
    if (worst >= 50) return vote(R, bot.id, false);
    if (g.mission === 0 && g.track < 2) return vote(R, bot.id, Math.random() < 0.75);
    return vote(R, bot.id, worst < (g.team.includes(bot.id) ? 1.2 : 0.7) || (g.track >= 3 && worst < 2.5));
  }
  if (bot.spy) {
    if (g.track >= 4) return vote(R, bot.id, false);
    const sp = knownSpies(R, bot);
    const has = g.team.some(id => sp.has(id));
    return vote(R, bot.id, has ? Math.random() < 0.92 : Math.random() < 0.25);
  }
  if (g.track >= 4) return vote(R, bot.id, true);
  const { prob, clean } = infer(R, bot, bot.role === "cmd" && Math.random() < 0.4);
  prob[bot.id] = -1;
  const best = R.players.map(p => p.id).sort((a, b) => prob[a] - prob[b]).slice(0, g.team.length);
  const c = clean(g.team), cb = clean(best);
  if (c === 0) return vote(R, bot.id, false);
  if (g.mission === 0 && g.track < 2) return vote(R, bot.id, g.team.includes(bot.id) || Math.random() < 0.6);
  const slack = 0.8 - g.track * 0.12;
  return vote(R, bot.id, c >= cb * slack);
}
function botMission(R, bot) {
  const g = R.g;
  if (!bot.spy) return playMission(R, bot.id, "S");
  if (lvl(R) === "easy") return playMission(R, bot.id, "F");
  const losses = g.results.filter(r => !r.ok).length;
  const needF = twoFail(R) ? 2 : 1;
  const sp = knownSpies(R, bot);
  const mine = g.team.filter(id => sp.has(id));
  if (bot.role === "blind") return playMission(R, bot.id, g.mission === 0 && Math.random() < 0.4 ? "S" : "F");
  if (mine.length < needF) return playMission(R, bot.id, "S");
  const failers = mine.sort((a, b) => idx(R, a) - idx(R, b)).slice(0, needF);
  if (!failers.includes(bot.id)) return playMission(R, bot.id, "S");
  if (losses >= 2) return playMission(R, bot.id, "F");
  if (g.mission === 0 && Math.random() < (lvl(R) === "hard" ? 0.35 : 0.1)) return playMission(R, bot.id, "S");
  return playMission(R, bot.id, "F");
}
function botWindow(R, bot) {
  const g = R.g, w = g.window;
  if (lvl(R) === "easy") { const t = g.team[rand(g.team.length)]; return decideWindow(R, bot.id, Math.random() < 0.3, t); }
  const sp = bot.spy ? knownSpies(R, bot) : null;
  const sc = scoreFor(R, bot);
  if (w.kind === "strong") {
    const ld = leaderId(R);
    const use = bot.spy ? !sp.has(ld) && Math.random() < 0.5 : sc[ld] > 1.2 && Math.random() < 0.7;
    return decideWindow(R, bot.id, use);
  }
  if (w.kind === "noconf") {
    const has = bot.spy ? g.team.some(id => sp.has(id)) : false;
    const use = bot.spy ? !has && Math.random() < 0.7 : Math.max(...g.team.map(id => sc[id])) >= 2;
    return decideWindow(R, bot.id, use);
  }
  if (w.kind === "eye") {
    const t = g.team.slice().sort((a, b) => sc[b] - sc[a]).find(id => Math.abs(sc[id]) < 90);
    return decideWindow(R, bot.id, !!t, t);
  }
  if (w.kind === "spot") {
    if (bot.spy) {
      const t = g.team.find(id => !sp.has(id) && g.mcards[id] === "S");
      return decideWindow(R, bot.id, false, t);
    }
    const t = g.team.filter(id => id !== bot.id).sort((a, b) => sc[b] - sc[a])[0];
    return decideWindow(R, bot.id, !!t && sc[t] < 90 && sc[t] > 0.5, t);
  }
  return decideWindow(R, bot.id, false);
}
function botDeal(R, bot) {
  const g = R.g;
  const others = R.players.filter(p => p.id !== bot.id).map(p => p.id);
  const sc = scoreFor(R, bot);
  const sp = bot.spy ? knownSpies(R, bot) : null;
  const to = g.plot.drawn.map(card => {
    let pool = others;
    if (bot.spy && (card === "noconf" || card === "strong" || card === "spot")) { const s = others.filter(id => sp.has(id)); if (s.length) pool = s; }
    else if (!bot.spy) pool = others.slice().sort((a, b) => sc[a] - sc[b]).slice(0, Math.max(2, Math.ceil(others.length / 2)));
    return pool[rand(pool.length)];
  });
  return assignPlot(R, bot.id, to);
}
function botPlotAct(R, bot) {
  const g = R.g, c = g.plot.act.card;
  const sc = scoreFor(R, bot);
  if (c === "overheard") {
    const nb = neighbors(R, bot.id).sort((a, b) => Math.abs(sc[a]) - Math.abs(sc[b]));
    return plotAct(R, bot.id, nb[0]);
  }
  if (c === "openup") {
    const others = R.players.filter(p => p.id !== bot.id).map(p => p.id);
    let pool = others;
    if (bot.spy) { const sp = knownSpies(R, bot); const s = others.filter(id => sp.has(id)); if (s.length) pool = s; }
    return plotAct(R, bot.id, pool[rand(pool.length)]);
  }
  if (c === "take") {
    const val = { noconf: 4, strong: 3, spot: 2, eye: 1 };
    let best = null;
    R.players.forEach(p => { if (p.id === bot.id) return; (g.plot.hands[p.id] || []).forEach(card => { if (!best || val[card] > val[best.card]) best = { id: p.id, card }; }); });
    return plotAct(R, bot.id, best.id, best.card);
  }
  return false;
}
function botLady(R, bot) {
  const g = R.g;
  const cand = R.players.filter(p => p.id !== bot.id && !g.lady.used.includes(p.id)).map(p => p.id);
  if (lvl(R) === "easy") return ladyPick(R, bot.id, cand[rand(cand.length)]);
  const sc = scoreFor(R, bot);
  const unk = cand.filter(id => Math.abs(sc[id]) < 90);
  const pool = unk.length ? unk : cand;
  let t;
  if (bot.spy) { const sp = knownSpies(R, bot); const r = pool.filter(id => !sp.has(id)); t = (r.length ? r : pool)[rand((r.length ? r : pool).length)]; }
  else t = pool.slice().sort((a, b) => sc[b] - sc[a])[0];
  return ladyPick(R, bot.id, t);
}
function botAssassin(R, bot) {
  const g = R.g;
  const cand = R.players.filter(p => !p.spy);
  if (lvl(R) === "easy") return assassinate(R, bot.id, cand[rand(cand.length)].id);
  const sc = {};
  cand.forEach(p => (sc[p.id] = Math.random() * 0.5));
  g.votesLog.forEach(v => {
    const dirty = v.team.some(id => P(R, id).spy);
    cand.forEach(p => {
      if (v.votes[p.id] === undefined) return;
      if (dirty && !v.votes[p.id]) sc[p.id] += 1;
      if (dirty && v.votes[p.id]) sc[p.id] -= 1;
      if (!dirty && v.votes[p.id]) sc[p.id] += 0.3;
    });
    if (v.leader && sc[v.leader] !== undefined && !dirty) sc[v.leader] += 0.8;
  });
  const t = cand.sort((a, b) => sc[b.id] - sc[a.id])[0];
  return assassinate(R, bot.id, t.id);
}
function botChatAfterMission(R, rec) {
  if (rec.ok || Math.random() < 0.3) return;
  const bots = R.players.filter(p => p.bot && !rec.team.includes(p.id));
  if (!bots.length) return;
  const b = bots[rand(bots.length)];
  const sc = scoreFor(R, b);
  let t = rec.team.slice().sort((x, y) => sc[y] - sc[x])[0];
  if (b.spy) { const sp = knownSpies(R, b); const r = rec.team.filter(id => !sp.has(id)); if (r.length) t = r[rand(r.length)]; }
  const lines = ["فيه أحد يكذب علينا… أشك في " + nm(R, t), nm(R, t) + "، وش عندك تقول؟", "أنا ما أثق بـ " + nm(R, t) + " بعد هالمهمة"];
  say(R, b, lines[rand(lines.length)]);
}
function botLadyClaim(R, pid, t) {
  const p = P(R, pid); if (!p.bot) return;
  let claim = loyal(t);
  if (p.spy) { const sp = knownSpies(R, p); claim = sp.has(t.id) ? "res" : Math.random() < 0.5 ? "spy" : "res"; }
  say(R, p, "فحصت " + t.name + " وطلع " + (claim === "spy" ? (R.settings.theme === "avalon" ? "من أتباع موردريد" : "جاسوس") : (R.settings.theme === "avalon" ? "من أتباع آرثر" : "مقاوم")));
}

/* pending actors: returns list of {id, fn} for everyone who must act now */
function pending(R) {
  const g = R.g; if (!g || R.status !== "play") return [];
  const out = [];
  const ld = R.players[g.leader];
  switch (g.phase) {
    case "propose": out.push({ p: ld, fn: botPropose }); break;
    case "deal": out.push({ p: ld, fn: botDeal }); break;
    case "plotAct": out.push({ p: P(R, g.plot.act.to), fn: botPlotAct }); break;
    case "vote": R.players.forEach(p => { if (g.votes[p.id] === undefined) out.push({ p, fn: botVote }); }); break;
    case "mission": g.team.forEach(id => { if (!g.mcards[id]) out.push({ p: P(R, id), fn: botMission }); }); break;
    case "window": g.window.elig.forEach(id => { if (!g.window.dec[id]) out.push({ p: P(R, id), fn: botWindow }); }); break;
    case "lady": out.push({ p: P(R, g.lady.holder), fn: botLady }); break;
    case "assassin": out.push({ p: R.players.find(p => p.role === "asn"), fn: botAssassin }); break;
  }
  return out;
}
/* run one step of bot actions; humans too when force=true. returns true if anything changed */
function botStep(R, force) {
  const list = pending(R).filter(x => x.p && (x.p.bot || force));
  if (!list.length) return false;
  const phase = R.g.phase;
  const simultaneous = phase === "vote" || phase === "mission" || phase === "window";
  const todo = simultaneous ? list : [list[0]];
  for (const x of todo) { if (R.g.phase !== phase) break; x.fn(R, x.p); }
  return true;
}

module.exports = {
  newRoom, addPlayer, addBot, startGame, propose, vote, playMission, assignPlot, plotAct, decideWindow, ladyPick, assassinate,
  view, botStep, pending, say, cleanName, PLOT_NAME, SIZES
};
