// ============================================================
//  AL-SAT MOTORU v4.1 (MR_TP15) — n8n Code node (typeVersion 2)
//  v4.1: ag-hang korumasi — her HTTP istegi timeout'lu, tur butcesi, kilit heartbeat.
//    (2026-07-08: timeout'suz istek asildi -> runner 300sn'de oldu -> 3 execution birden dustu)
//  Workflow: Schedule (her 10 sn) -> BU Code node.
//  STRATEJI DEGISTI: momentum/trend-takibi -> MEAN-REVERSION (dip-alim), 1 GUNLUK mum.
//    Backtest'te (bot/backtest.mjs, MR_TP15) dogrulandi: ayida ~basabas + bogada mutevazi kar.
//    Giris (kapanmis 1g mumda): RSI14 <= 25 VE Bollinger %B <= 0 (fiyat alt bandin altinda).
//    Cikis: ATR-stop giris-2.5xATR | kar-al giris+1.5xATR | hedef %B>=0.55 VEYA RSI>=55 | zaman-stop 10 gun.
//  Sinyal KAPANMIS mumda; ATR-stop/kar-al CANLI fiyatta (10sn, mum-ici yakalar). intervalMs PARAMETRIK.
//  Korunan altyapi: fee-safe satis, kilit, $ K/Z, nakit tampon, gunluk zarar devre-kesici, skor(derinlik) onceligi,
//    ATR-stop sonrasi cooldown+manuel /al onayi, non-stop cikis sonrasi ayni mumda rebuy yok, tradeLog.
//  Depo: /home/node/.n8n/bot-state.json  positions:{SYM:{entryPrice,qty,cost,atrEntry,mode,openedAt}}
// ============================================================
const crypto = require('crypto');
const fs = require('fs');
const STATE_FILE = '/home/node/.n8n/bot-state.json';
const LOCK_FILE = '/home/node/.n8n/bot-lock.json';
const KEY = $env.BINANCE_TESTNET_KEY, SECRET = $env.BINANCE_TESTNET_SECRET;
const TG_TOKEN = $env.TELEGRAM_BOT_TOKEN, TG_CHAT = $env.TELEGRAM_CHAT_ID;
const BASE = 'https://testnet.binance.vision';
const PUB = 'https://api.binance.com';
const CFG = {
  interval: '1d', klimit: 250, intervalMs: 86400000,   // 1 GUNLUK mum (intervalMs mum-sonu/rebuy hesabi icin)
  mr: {                                                 // MR_TP15 (backtest'te dogrulanmis)
    rsiMax: 25, bMax: 0,                                // giris: RSI14 <= 25 VE %B <= 0
    exitB: 0.55, exitRsi: 55,                           // hedef cikis: orta-band ustu VEYA RSI normallesti
    maxHoldBars: 10,                                    // zaman-stopu (gun)
    stopAtrMult: 2.0,                                   // sert stop: giris - 2.0*ATR (FINAL: Fable dogrulamasi, 2.5->2.0)
    tpAtrMult: 1.5                                      // kar-al: giris + 1.5*ATR (mum-ici, canli fiyat)
  },
  positionPct: 0.10, minNotional: 10, maxPositions: 10,
  cashBufferPct: 0.15,              // sermayenin en az %15'i hep bosta (nakit tampon)
  dailyLossLimitPct: 0.05,          // gunde bu kadar gerceklesen zarar -> yeni alim dur (devre kesici)
  stopCooldownMs: 60 * 60 * 1000, lockStaleMs: 45 * 1000,   // stale > en uzun sessiz aralik (satis: 8+15+5=28sn)
  http: { read: 8000, order: 15000, tg: 5000 },  // HER istek timeout'lu (asagi bkz.)
  budgetMs: 60 * 1000,              // tur butcesi; asilirsa temiz cikilir (runner'in 300sn limitinden once)
  budgetAlertMs: 60 * 60 * 1000,    // butce uyarisi en fazla saatte bir
  w: { trend: 0.25, macd: 0.20, rsi: 0.15, adx: 0.15, volume: 0.10, boll: 0.10, obv: 0.05 }
};
const _http = (typeof $helpers !== 'undefined' && $helpers.httpRequest) ? $helpers.httpRequest : this.helpers.httpRequest;
// Timeout'suz istek, ag asilinca (TCP hang) sonsuza kadar bekler; n8n task runner'i 300sn'de
// "donmus" sayip oldurur ve o an calisan diger execution'lari da dusurur. Bu yuzden HER istek timeout'lu.
const _req = (o, ms) => _http(Object.assign({}, o, { timeout: ms }));
const T0 = Date.now();
const outOfBudget = () => Date.now() - T0 > CFG.budgetMs;
const fmt = n => Number(Number(n).toFixed(8)).toString();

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

// score: KAPANMIS mum dizisi (k) uzerinde; MR icin rsi + %B + atr doner (comp/adx bilgi amacli)
function score(k) {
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
  const comp = w.trend * cTrend + w.macd * cMacd + w.rsi * cRsi + w.adx * cAdx + w.volume * cVol + w.boll * cBoll + w.obv * cObv;
  return { comp: +comp.toFixed(3), adx: +adxr.adx.toFixed(1), rsi: +rsi.toFixed(1), b: +b.toFixed(3), atr: a };
}

function signedQS(params) { const _all = Object.assign({}, params, { timestamp: Date.now(), recvWindow: 5000 }); const qs = Object.keys(_all).map(function (k) { return k + '=' + encodeURIComponent(_all[k]); }).join('&'); const sig = crypto.createHmac('sha256', SECRET).update(qs).digest('hex'); return qs + '&signature=' + sig; }
async function acct() { return _req({ method: 'GET', url: BASE + '/api/v3/account?' + signedQS({}), headers: { 'X-MBX-APIKEY': KEY }, json: true }, CFG.http.read); }
async function placeOrder(p) { return _req({ method: 'POST', url: BASE + '/api/v3/order?' + signedQS(p), headers: { 'X-MBX-APIKEY': KEY }, json: true }, CFG.http.order); }
async function klines(sym) { return _req({ method: 'GET', url: PUB + '/api/v3/klines?symbol=' + sym + '&interval=' + CFG.interval + '&limit=' + CFG.klimit, json: true }, CFG.http.read); }
async function lotStep(sym) { const info = await _req({ method: 'GET', url: BASE + '/api/v3/exchangeInfo?symbol=' + sym, json: true }, CFG.http.read); const lot = info.symbols[0].filters.find(f => f.filterType === 'LOT_SIZE'); return { step: parseFloat(lot.stepSize), dec: (lot.stepSize.split('.')[1] || '').replace(/0+$/, '').length }; }
async function tg(text) { try { await _req({ method: 'GET', url: 'https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage?chat_id=' + TG_CHAT + '&text=' + encodeURIComponent(text), json: true }, CFG.http.tg); } catch (e) {} }

async function sellPosition(sym, pos, livePrice, balances, reason, isStop, now, state, results) {
  try {
    const ls = await lotStep(sym);
    const base = sym.replace('USDT', '');
    const avail = Math.min(pos.qty, balances[base] != null ? balances[base] : pos.qty);
    const q = (Math.floor(avail / ls.step) * ls.step).toFixed(ls.dec);
    const r = await placeOrder({ symbol: sym, side: 'SELL', type: 'MARKET', quantity: q });
    const proceeds = parseFloat(r.cummulativeQuoteQty || (livePrice * parseFloat(r.executedQty || q)));
    const cost = pos.cost != null ? pos.cost : pos.entryPrice * pos.qty;
    const pnlUsd = proceeds - cost;
    const pnlPct = (livePrice - pos.entryPrice) / pos.entryPrice * 100;
    const emoji = pnlUsd >= 0 ? '🟢' : '🔴';
    await tg((isStop ? '🛑' : '📉') + ' ' + sym + ' SATILDI\n' + reason + '\nMiktar: ' + fmt(r.executedQty) + '\nGiris: $' + fmt(pos.entryPrice) + ' -> Cikis ~$' + fmt(livePrice) + '\n' + emoji + ' K/Z: $' + pnlUsd.toFixed(2) + ' (%' + pnlPct.toFixed(2) + ')\nEmir No: ' + r.orderId);
    state.tradeLog.push({ t: now, sym, side: 'SELL', price: +livePrice, qty: +parseFloat(r.executedQty || 0), usd: +proceeds.toFixed(2), pnlUsd: +pnlUsd.toFixed(2), reason });
    delete state.positions[sym];
    if (isStop) state.cooldowns[sym] = { until: now + CFG.stopCooldownMs, entryPrice: pos.entryPrice, exitPrice: livePrice, pnlUsd: +pnlUsd.toFixed(2), pnlPct: +pnlPct.toFixed(2) };
    else state.noBuyUntil[sym] = (Math.floor(now / CFG.intervalMs) + 1) * CFG.intervalMs; // non-stop cikis: mum kapanana kadar rebuy yok
    results.push({ json: { sym, action: 'SELL', reason, pnlUsd: +pnlUsd.toFixed(2), pnlPct: +pnlPct.toFixed(2) } });
  } catch (e) { const body = e && e.response && e.response.body ? e.response.body : (e.message || String(e)); await tg('⚠️ ' + sym + ' SATIS HATASI: ' + (typeof body === 'string' ? body : JSON.stringify(body))); results.push({ json: { sym, action: 'SELL_FAIL', err: String(body) } }); }
}

// kilit — her sembolde yenilenir (heartbeat): canli tur kilidi taze tutar, olen execution'in kilidi bayatlar
const touchLock = () => { try { fs.writeFileSync(LOCK_FILE, JSON.stringify({ ts: Date.now() })); } catch (e) {} };
try { const lk = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); if (Date.now() - lk.ts < CFG.lockStaleMs) return [{ json: { note: 'locked_skip' } }]; } catch (e) {}
touchLock();

let state; try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { state = {}; }
state.watchlist = state.watchlist || [];
state.positions = state.positions || {};
state.cooldowns = state.cooldowns || {};
state.pendingApproval = state.pendingApproval || {};
state.noBuyUntil = state.noBuyUntil || {};
state.tradeLog = state.tradeLog || [];

const balances = {};
try { const a = await acct(); for (const b of a.balances) balances[b.asset] = parseFloat(b.free); } catch (e) { try { fs.unlinkSync(LOCK_FILE); } catch (_) {} return [{ json: { error: 'account_failed: ' + (e.message || e) } }]; }
let freeUSDT = balances.USDT || 0;
const now = Date.now();
const results = [];

// POZISYONLULAR ONCE: butce dolarsa atlanan sembol daima pozisyonsuz olsun (stop/kar-al asla kacmasin)
const symbols = Array.from(new Set(state.watchlist.concat(Object.keys(state.positions))))
  .sort((a, b) => (state.positions[b] ? 1 : 0) - (state.positions[a] ? 1 : 0));
const buyCandidates = [];   // pass 2'de asiri-satim derinligi onceligiyle alinacak adaylar
let budgetSkipped = 0;      // butce dolunca islenmeden kalan sembol sayisi

for (let i = 0; i < symbols.length; i++) {
  const sym = symbols[i];
  if (outOfBudget()) { budgetSkipped = symbols.length - i; break; }
  touchLock();
  let kl; try { kl = await klines(sym); } catch (e) { results.push({ json: { sym, error: 'klines_failed' } }); continue; }
  if (!Array.isArray(kl) || kl.length < 210) { results.push({ json: { sym, error: 'not_enough_data' } }); continue; }
  const closed = kl.slice(0, kl.length - 1);         // KAPANMIS mumlar (sinyal)
  const sc = score(closed); const rsi = sc.rsi, b = sc.b, atrNow = sc.atr;
  const livePrice = +kl[kl.length - 1][4];           // CANLI fiyat (ATR-stop / kar-al)
  const pos = state.positions[sym];

  if (pos) {
    const atrEntry = pos.atrEntry || atrNow;         // eski (momentum) pozisyon guvenligi: ATR yoksa gunceli kullan
    const barsHeld = pos.openedAt ? Math.floor((now - pos.openedAt) / CFG.intervalMs) : 0;
    const stopPrice = pos.entryPrice - CFG.mr.stopAtrMult * atrEntry;
    const tpPrice = pos.entryPrice + CFG.mr.tpAtrMult * atrEntry;
    const pnlPct = (livePrice - pos.entryPrice) / pos.entryPrice * 100;
    if (livePrice <= stopPrice) await sellPosition(sym, pos, livePrice, balances, 'ATR-STOP (giris-' + CFG.mr.stopAtrMult + 'xATR, %' + pnlPct.toFixed(1) + ')', true, now, state, results);
    else if (livePrice >= tpPrice) await sellPosition(sym, pos, livePrice, balances, 'KAR-AL (giris+' + CFG.mr.tpAtrMult + 'xATR, %' + pnlPct.toFixed(1) + ')', false, now, state, results);
    else if (b >= CFG.mr.exitB || rsi >= CFG.mr.exitRsi) await sellPosition(sym, pos, livePrice, balances, 'HEDEF (orta-band/RSI normal: %B ' + b.toFixed(2) + ', RSI ' + rsi.toFixed(0) + ')', false, now, state, results);
    else if (barsHeld >= CFG.mr.maxHoldBars) await sellPosition(sym, pos, livePrice, balances, 'ZAMAN-STOP (' + barsHeld + ' gun)', false, now, state, results);
    else results.push({ json: { sym, action: 'HOLD', rsi, b, pnlPct: +pnlPct.toFixed(2), barsHeld } });
    continue;
  }

  const cd = state.cooldowns[sym];
  if (cd) {
    if (now < cd.until) { results.push({ json: { sym, action: 'COOLDOWN', kalanDk: Math.round((cd.until - now) / 60000) } }); continue; }
    if (!state.pendingApproval[sym]) {
      const emoji = cd.pnlUsd >= 0 ? '🟢' : '🔴';
      await tg('🔔 ' + sym + ' yeniden degerlendirme\nDaha once $' + fmt(cd.entryPrice) + ' aldik, $' + fmt(cd.exitPrice) + ' ATR-stop olduk.\n' + emoji + ' O islemde K/Z: $' + cd.pnlUsd + ' (%' + cd.pnlPct + ')\nRSI su an: ' + rsi + ' | %B: ' + b + '\nTekrar almak icin: /al ' + sym);
      state.pendingApproval[sym] = true;
    }
    results.push({ json: { sym, action: 'AWAIT_APPROVAL', rsi, b } });
    continue;
  }
  if (state.pendingApproval[sym]) { results.push({ json: { sym, action: 'AWAIT_APPROVAL', rsi, b } }); continue; }

  if (state.noBuyUntil[sym] && now < state.noBuyUntil[sym]) { results.push({ json: { sym, action: 'NO_REBUY_THIS_CANDLE' } }); continue; }
  if (state.watchlist.indexOf(sym) === -1) { results.push({ json: { sym, action: 'NONE_NOT_WATCHED', rsi, b } }); continue; }
  // MR GIRIS SINYALI: RSI14 <= 25 VE %B <= 0 -> pass 2'de en derin asiri-satim once alinir
  if (rsi <= CFG.mr.rsiMax && b <= CFG.mr.bMax) buyCandidates.push({ sym, rank: CFG.mr.rsiMax - rsi, rsi, b, livePrice, atr: atrNow });
  else results.push({ json: { sym, action: 'NONE', rsi, b } });
}

// PASS 2 — ASIRI-SATIM DERINLIGI ONCELIGI + nakit tampon + gunluk zarar limiti (devre kesici)
const investedCost = Object.values(state.positions).reduce((s, p) => s + (p.cost || 0), 0);
const totalCap = freeUSDT + investedCost;
const reserveUSDT = totalCap * CFG.cashBufferPct;
const dayStart = now - 86400000;
const realizedToday = state.tradeLog.filter(x => x.side === 'SELL' && x.t >= dayStart).reduce((s, x) => s + (x.pnlUsd || 0), 0);
const tradingHalted = realizedToday <= -CFG.dailyLossLimitPct * totalCap;
if (tradingHalted && (!state.haltAlertedAt || state.haltAlertedAt < dayStart)) { await tg('⛔ GUNLUK ZARAR LIMITI\nBugun gerceklesen: $' + realizedToday.toFixed(2) + '\nYeni alim DURDURULDU (acik pozisyonlar yonetilmeye devam eder).'); state.haltAlertedAt = now; }
buyCandidates.sort((a, b) => b.rank - a.rank);   // en derin asiri-satim (en dusuk RSI) once
for (const cand of buyCandidates) {
  const sym = cand.sym;
  if (outOfBudget()) { budgetSkipped++; results.push({ json: { sym, action: 'BUDGET_SKIP' } }); continue; }  // alim atlamak guvenli
  touchLock();
  if (tradingHalted) { results.push({ json: { sym, action: 'HALTED' } }); continue; }
  if (Object.keys(state.positions).length >= CFG.maxPositions) { results.push({ json: { sym, action: 'MAX_POSITIONS' } }); continue; }
  if (freeUSDT < CFG.minNotional) { results.push({ json: { sym, action: 'NO_CASH', rsi: cand.rsi } }); continue; }
  const quote = Math.min(freeUSDT, Math.max(CFG.minNotional, freeUSDT * CFG.positionPct));
  if (freeUSDT - quote < reserveUSDT) { results.push({ json: { sym, action: 'CASH_BUFFER', rsi: cand.rsi } }); continue; }
  try {
    const r = await placeOrder({ symbol: sym, side: 'BUY', type: 'MARKET', quoteOrderQty: quote.toFixed(2) });
    const eq = parseFloat(r.executedQty), cq = parseFloat(r.cummulativeQuoteQty), avg = eq ? cq / eq : cand.livePrice;
    if (!eq || eq <= 0) { results.push({ json: { sym, action: 'BUY_EMPTY', status: r.status } }); continue; }
    state.positions[sym] = { entryPrice: +avg.toFixed(8), qty: eq, cost: +cq.toFixed(8), atrEntry: cand.atr, mode: 'MR', openedAt: now };
    freeUSDT -= cq;
    await tg('🟢 ' + sym + ' ALINDI (dip-alim)\nRSI: ' + cand.rsi + ' | %B: ' + cand.b.toFixed(2) + '\nHarcanan: $' + cq.toFixed(2) + '\nMiktar: ' + fmt(eq) + '\nOrt. fiyat: $' + fmt(avg) + '\nKar-al ~$' + fmt(avg + CFG.mr.tpAtrMult * cand.atr) + ' | Stop ~$' + fmt(avg - CFG.mr.stopAtrMult * cand.atr) + '\nEmir No: ' + r.orderId);
    state.tradeLog.push({ t: now, sym, side: 'BUY', price: +avg.toFixed(8), qty: eq, usd: +cq.toFixed(2) });
    results.push({ json: { sym, action: 'BUY', rsi: cand.rsi, b: +cand.b.toFixed(3), spent: +cq.toFixed(2) } });
  } catch (e) { const body = e && e.response && e.response.body ? e.response.body : (e.message || String(e)); await tg('⚠️ ' + sym + ' ALIS HATASI: ' + (typeof body === 'string' ? body : JSON.stringify(body))); results.push({ json: { sym, action: 'BUY_FAIL', err: String(body) } }); }
}

// Butce doldu: sessiz kalmasin (ag yavas/asili demektir), ama 10sn'lik turda spam da olmasin
if (budgetSkipped) {
  results.push({ json: { note: 'budget_exceeded', skipped: budgetSkipped, elapsedMs: Date.now() - T0 } });
  if (!state.budgetAlertedAt || now - state.budgetAlertedAt > CFG.budgetAlertMs) {
    await tg('⏱️ AG YAVAS\n' + budgetSkipped + ' sembol bu turda atlandi (' + Math.round(CFG.budgetMs / 1000) + 'sn tur butcesi doldu).\nPozisyonlar once islendi: stop/kar-al korunuyor.');
    state.budgetAlertedAt = now;
  }
}

if (state.tradeLog.length > 500) state.tradeLog = state.tradeLog.slice(-500);
fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
try { fs.unlinkSync(LOCK_FILE); } catch (e) {}
if (results.length === 0) results.push({ json: { note: 'watchlist bos' } });
return results;
