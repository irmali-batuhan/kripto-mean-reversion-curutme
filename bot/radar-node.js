// ============================================================
//  RADAR — n8n Code node (typeVersion 2)
//  Workflow: Schedule (saatte 1) -> BU Code node.
//  Tum/top-hacim coinleri tarar+skorlar. Listeye eklenecek/cikarilacak
//  adaylar icin Telegram'a INLINE BUTONLU oneri gonderir. Butonlari Kontrol workflow isler.
//  Ortak depo: /home/node/.n8n/bot-state.json (kilit paylasilir). Skorlama = trader ile ayni.
//  Kaynak dosya: bot/radar-node.js
// ============================================================
const fs = require('fs');
const STATE_FILE = '/home/node/.n8n/bot-state.json';
const LOCK_FILE = '/home/node/.n8n/bot-lock.json';
const TG_TOKEN = $env.TELEGRAM_BOT_TOKEN, TG_CHAT = $env.TELEGRAM_CHAT_ID;
const PUB = 'https://api.binance.com';
const CFG = {
  interval: '1h', klimit: 300, topN: 40,
  addTh: 0.40, removeTh: -0.10,
  maxAddSuggest: 3, maxRmSuggest: 3,
  suggestCooldownMs: 6 * 60 * 60 * 1000,
  maxPositions: 10, lockStaleMs: 30 * 1000,
  w: { trend: 0.25, macd: 0.20, rsi: 0.15, adx: 0.15, volume: 0.10, boll: 0.10, obv: 0.05 }
};
const _http = (typeof $helpers !== 'undefined' && $helpers.httpRequest) ? $helpers.httpRequest : this.helpers.httpRequest;

const sma = a => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sign = v => (v > 0 ? 1 : v < 0 ? -1 : 0);
function ema(vals, p) { const k = 2 / (p + 1); let e = sma(vals.slice(0, p)); const o = new Array(p - 1).fill(null); o.push(e); for (let i = p; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); o.push(e); } return o; }
function wilderRSI(c, p) { if (c.length < p + 1) return null; let g = 0, l = 0; for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; } let ag = g / p, al = l / p; for (let i = p + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; ag = (ag * (p - 1) + (d > 0 ? d : 0)) / p; al = (al * (p - 1) + (d < 0 ? -d : 0)) / p; } if (al === 0) return 100; return 100 - 100 / (1 + ag / al); }
function macdHist(c) { const f = ema(c, 12), s = ema(c, 26); const m = c.map((_, i) => (f[i] != null && s[i] != null) ? f[i] - s[i] : null).filter(v => v != null); const sg = ema(m, 9); return m[m.length - 1] - sg[sg.length - 1]; }
function pctB(c, p, mu) { p = p || 20; mu = mu || 2; const s = c.slice(-p), m = sma(s), sd = Math.sqrt(sma(s.map(x => (x - m) ** 2))); const u = m + mu * sd, lo = m - mu * sd, pr = c[c.length - 1]; return u === lo ? 0.5 : (pr - lo) / (u - lo); }
function atr(h, l, c, p) { p = p || 14; const tr = []; for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); let a = sma(tr.slice(0, p)); for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p; return a; }
function adxDI(h, l, c, p) { p = p || 14; const pd = [], md = [], tr = []; for (let i = 1; i < c.length; i++) { const up = h[i] - h[i - 1], dn = l[i - 1] - l[i]; pd.push(up > dn && up > 0 ? up : 0); md.push(dn > up && dn > 0 ? dn : 0); tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); } const wl = a => { let s = a.slice(0, p).reduce((x, y) => x + y, 0); const o = [s]; for (let i = p; i < a.length; i++) { s = s - s / p + a[i]; o.push(s); } return o; }; const t = wl(tr), P = wl(pd), M = wl(md); const dip = [], dim = [], dx = []; for (let i = 0; i < t.length; i++) { const a = 100 * P[i] / t[i], b = 100 * M[i] / t[i]; dip.push(a); dim.push(b); dx.push(100 * Math.abs(a - b) / (a + b || 1)); } let adx = sma(dx.slice(0, p)); for (let i = p; i < dx.length; i++) adx = (adx * (p - 1) + dx[i]) / p; return { adx, diPlus: dip[dip.length - 1], diMinus: dim[dim.length - 1] }; }
function obvSlope(c, v, look) { look = look || 10; const o = [0]; for (let i = 1; i < c.length; i++) o.push(o[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0)); const s = o.slice(-look), n = s.length, xs = [...Array(n).keys()], mx = sma(xs), my = sma(s); let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (s[i] - my); den += (xs[i] - mx) ** 2; } const sl = den ? num / den : 0; return clamp(sl / (Math.abs(my) || 1) * 3, -1, 1); }

// Radar: son OLUSMAMIS mumu disla (kapali mumlar -> daha stabil kesif)
function score(kl) {
  const k = kl.slice(0, kl.length - 1);
  const h = k.map(r => +r[2]), l = k.map(r => +r[3]), c = k.map(r => +r[4]), v = k.map(r => +r[5]);
  const price = c[c.length - 1];
  const e50 = ema(c, 50).at(-1), e200 = ema(c, 200).at(-1);
  const rsi = wilderRSI(c, 14), hist = macdHist(c), a = atr(h, l, c, 14);
  const adxr = adxDI(h, l, c, 14), b = pctB(c, 20, 2);
  const vr = v.at(-1) / sma(v.slice(-21, -1)), lc = c.at(-1) - c.at(-2);
  const cTrend = clamp((e50 - e200) / e200 * 8, -1, 1);
  const cMacd = clamp(hist / (a || price * 0.01), -1, 1);
  let cRsi = clamp((rsi - 50) / 20, -1, 1); if (rsi > 78) cRsi -= (rsi - 78) / 30; cRsi = clamp(cRsi, -1, 1);
  const cAdx = clamp((adxr.diPlus - adxr.diMinus) / 25, -1, 1) * clamp(adxr.adx / 40, 0.2, 1);
  const cVol = clamp(vr - 1, 0, 1) * sign(lc);
  const cBoll = clamp((b - 0.5) * 2, -1, 1);
  const cObv = obvSlope(c, v, 10);
  const w = CFG.w;
  return +(w.trend * cTrend + w.macd * cMacd + w.rsi * cRsi + w.adx * cAdx + w.volume * cVol + w.boll * cBoll + w.obv * cObv).toFixed(3);
}

const q = params => Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
async function tgButtons(text, buttons) { try { await _http({ method: 'GET', url: 'https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage?' + q({ chat_id: TG_CHAT, text, reply_markup: JSON.stringify({ inline_keyboard: buttons }) }), json: true }); } catch (e) {} }

// 1) EVREN TARA + SKORLA (kilit YOK)
const EXCLUDE = /(UP|DOWN|BULL|BEAR)USDT$|^(USDC|FDUSD|TUSD|BUSD|EUR|TRY|DAI|PAXG|XAUT|USD1|USDS|USDE|AEUR|EURI)USDT$/;
let tickers;
try { tickers = await _http({ method: 'GET', url: PUB + '/api/v3/ticker/24hr', json: true }); } catch (e) { return [{ json: { error: 'ticker_failed' } }]; }
const universe = tickers.filter(t => t.symbol.endsWith('USDT') && !EXCLUDE.test(t.symbol) && +t.quoteVolume > 0)
  .sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, CFG.topN).map(t => t.symbol);
const scores = {};
for (const s of universe) { try { const kl = await _http({ method: 'GET', url: PUB + '/api/v3/klines?symbol=' + s + '&interval=' + CFG.interval + '&limit=' + CFG.klimit, json: true }); if (Array.isArray(kl) && kl.length >= 210) scores[s] = score(kl); } catch (e) {} }

// 2) KILIT AL + STATE OKU + KARAR
try { const lk = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); if (Date.now() - lk.ts < CFG.lockStaleMs) return [{ json: { note: 'locked_skip' } }]; } catch (e) {}
fs.writeFileSync(LOCK_FILE, JSON.stringify({ ts: Date.now() }));
let state; try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { state = {}; }
state.watchlist = state.watchlist || [];
state.positions = state.positions || {};
state.cooldowns = state.cooldowns || {};
state.suggested = state.suggested || {};

const now = Date.now();
const inList = new Set(state.watchlist);
const held = new Set(Object.keys(state.positions));
const notRecent = s => !state.suggested[s] || (now - state.suggested[s] > CFG.suggestCooldownMs);
const slots = CFG.maxPositions - state.watchlist.length;

const addCands = universe.filter(s => scores[s] != null && scores[s] >= CFG.addTh && !inList.has(s) && !held.has(s) && !state.cooldowns[s] && notRecent(s)).sort((a, b) => scores[b] - scores[a]).slice(0, Math.max(0, Math.min(CFG.maxAddSuggest, slots)));
const rmCands = state.watchlist.filter(s => scores[s] != null && scores[s] <= CFG.removeTh && notRecent(s)).slice(0, CFG.maxRmSuggest);

const outbox = [];
for (const s of addCands) { state.suggested[s] = now; outbox.push({ text: '🟢 ' + s + ' skoru guclu: +' + scores[s] + '\nTakip listesine ekleyelim mi?', buttons: [[{ text: '✅ Ekle', callback_data: 'add:' + s }, { text: '❌ Yok', callback_data: 'no:' + s }]] }); }
for (const s of rmCands) { state.suggested[s] = now; outbox.push({ text: '🔴 ' + s + ' skoru bozuldu: ' + scores[s] + '\nTakipten cikaralim mi?', buttons: [[{ text: '🗑️ Cikar', callback_data: 'rm:' + s }, { text: '👍 Kalsin', callback_data: 'keep:' + s }]] }); }

fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
try { fs.unlinkSync(LOCK_FILE); } catch (e) {}

// 3) ONERILERI GONDER (kilit YOK)
for (const o of outbox) await tgButtons(o.text, o.buttons);

return [{ json: { scanned: universe.length, adaySayisi: addCands.length + rmCands.length, add: addCands, rm: rmCands } }];
