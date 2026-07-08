// ============================================================
//  GUN SONU RAPORU — n8n Code node (typeVersion 2)
//  Workflow: Schedule (HER DAKIKA) -> BU Code node.
//  Gunde SADECE 1 kez, aksam CFG.reportHour'dan sonraki ilk firsatta gonderir.
//  Mac uykudaysa 23:59 cron'u kaciriyordu; artik "bekleyen gun" mantigi var:
//  aksam kacirilirsa gece/sabah ilk uyanista GECIKMELI olarak gonderir.
//  Rapor ayrica BOT SAGLIGI + PIYASA REJIMI + DIP TARAMASI ozeti icerir.
//  Kaynak: bot/daily-report-node.js
// ============================================================
const fs = require('fs');
const crypto = require('crypto');

const CFG = {
  reportHour: 21,      // Istanbul saati — bu saatten sonra gunun raporu "bekliyor" sayilir
  lateWarnMin: 90,     // planlanan andan bu kadar gec gonderilirse mesaja "gecikmeli" yaz
  // Trader ile AYNI kalmali (bot/trader-node.js CFG) — sadece raporlama icin okunur, karar vermez:
  mr: { rsiMax: 25, bMax: 0 },
  maxPositions: 10, cashBufferPct: 0.15, dailyLossLimitPct: 0.05,
  uptimeKeepMs: 26 * 3600000,   // tick gecmisini bu kadar geriye tut
  scanLimit: 250,               // EMA200 icin >=210 mum lazim
};

const STATE_FILE = '/home/node/.n8n/bot-state.json';
const HIST_FILE = '/home/node/.n8n/daily-history.jsonl';
const TICK_FILE = '/home/node/.n8n/uptime-ticks.json';
const TG_TOKEN = $env.TELEGRAM_BOT_TOKEN, TG_CHAT = $env.TELEGRAM_CHAT_ID;
const KEY = $env.BINANCE_TESTNET_KEY, SECRET = $env.BINANCE_TESTNET_SECRET;
const BASE = 'https://testnet.binance.vision';
const PUB = 'https://api.binance.com';
const IST = 3 * 3600000; // Turkiye sabit UTC+3 (DST yok)
const _http = (typeof $helpers !== 'undefined' && $helpers.httpRequest) ? $helpers.httpRequest : this.helpers.httpRequest;
const fmt = n => Number(Number(n).toFixed(8)).toString();
const q = p => Object.keys(p).map(k => k + '=' + encodeURIComponent(p[k])).join('&');
// tg(): basarili mi donduruyor — sadece basariliysa gecmise yazariz, yoksa sonraki dakika tekrar dener
async function tg(text) { try { await _http({ method: 'GET', url: 'https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage?' + q({ chat_id: TG_CHAT, text }), json: true }); return true; } catch (e) { return false; } }
async function priceOf(sym) { try { const r = await _http({ method: 'GET', url: PUB + '/api/v3/ticker/price?symbol=' + sym, json: true }); return parseFloat(r.price); } catch (e) { return null; } }
async function klines(sym) { try { const r = await _http({ method: 'GET', url: PUB + '/api/v3/klines?symbol=' + sym + '&interval=1d&limit=' + CFG.scanLimit, json: true }); return r.map(k => ({ h: +k[2], l: +k[3], c: +k[4] })); } catch (e) { return null; } }
function signedQS(p) { const a = Object.assign({}, p, { timestamp: Date.now(), recvWindow: 5000 }); const s = Object.keys(a).map(k => k + '=' + encodeURIComponent(a[k])).join('&'); return s + '&signature=' + crypto.createHmac('sha256', SECRET).update(s).digest('hex'); }
// DIKKAT: hata durumunda 0 DEGIL null doner. 0 donerse rapor "$0.00 varlik" diye gonderilir,
// gecmise cop yazilir ve gun "gonderildi" isaretlenip gercek rapor sonsuza dek kaybolur.
async function freeUSDTbal() { try { const a = await _http({ method: 'GET', url: BASE + '/api/v3/account?' + signedQS({}), headers: { 'X-MBX-APIKEY': KEY }, json: true }); for (const b of a.balances) if (b.asset === 'USDT') return parseFloat(b.free); return 0; } catch (e) { return null; } }

// ---- indikatorler (trader ile ayni tanimlar; sadece raporlama icin) ----
function ema(a, p) { const k = 2 / (p + 1); let e = a.slice(0, p).reduce((x, y) => x + y, 0) / p; for (let i = p; i < a.length; i++) e = a[i] * k + e * (1 - k); return e; }
function rsi14(c) { let g = 0, l = 0; for (let i = 1; i <= 14; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; } g /= 14; l /= 14; for (let i = 15; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * 13 + (d > 0 ? d : 0)) / 14; l = (l * 13 + (d < 0 ? -d : 0)) / 14; } return l === 0 ? 100 : 100 - 100 / (1 + g / l); }
function pctB(c) { const s = c.slice(-20); const m = s.reduce((x, y) => x + y, 0) / 20; const sd = Math.sqrt(s.reduce((x, y) => x + (y - m) * (y - m), 0) / 20); const up = m + 2 * sd, lo = m - 2 * sd; return up === lo ? 0.5 : (c[c.length - 1] - lo) / (up - lo); }

const now = Date.now();

// ---- 0) UPTIME TICK: bu node her dakika kosuyor -> kendi tick'i n8n'in ayakta oldugu suredir.
// Trader de ayni n8n icinde 10sn'de bir kostugu icin bu, trader kapsamasinin dogru vekilidir.
// Erken cikistan ONCE yaziyoruz ki "atlanan" dakikalar da sayilsin.
let ticks = [];
try { ticks = JSON.parse(fs.readFileSync(TICK_FILE, 'utf8')); if (!Array.isArray(ticks)) ticks = []; } catch (e) {}
ticks.push(now);
ticks = ticks.filter(t => t > now - CFG.uptimeKeepMs);
try { fs.writeFileSync(TICK_FILE, JSON.stringify(ticks)); } catch (e) {}

// ---- 1) HANGI GUNUN RAPORU BEKLIYOR? -------------------------------
const istNow = new Date(now + IST);
const istHour = istNow.getUTCHours();
const dueDate = new Date(now + IST - (istHour < CFG.reportHour ? 24 * 3600000 : 0));
const dueStr = dueDate.toISOString().slice(0, 10);
const dueTs = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate(), CFG.reportHour, 0, 0) - IST;

// ---- 2) O GUN ZATEN GONDERILDI MI? (erken cikis, HTTP yok) ----------
let hist = [];
try {
  hist = fs.readFileSync(HIST_FILE, 'utf8').split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
} catch (e) {}
if (hist.some(h => h.date === dueStr)) {
  return [{ json: { skipped: true, reason: 'already_sent', date: dueStr } }];
}

// ---- 3) PORTFOY ------------------------------------------------------
let state; try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { state = {}; }
const positions = state.positions || {};
const tradeLog = state.tradeLog || [];
const watchlist = state.watchlist || [];

// Islem penceresi: son rapordan bu yana (yoksa 24 saat) — gecikmeli raporda bile muhasebe suregen kalir
const lastTs = hist.length ? Math.max.apply(null, hist.map(h => h.ts || 0)) : 0;
const sinceTs = lastTs > 0 ? lastTs : now - 24 * 3600000;
const todays = tradeLog.filter(x => x.t >= sinceTs);
const buys = todays.filter(x => x.side === 'BUY');
const sells = todays.filter(x => x.side === 'SELL');
const realized = sells.reduce((s, x) => s + (x.pnlUsd || 0), 0);

let unreal = 0, posValue = 0, dataOk = true; const posLines = [];
for (const s of Object.keys(positions)) {
  const pr = await priceOf(s); const p = positions[s];
  if (pr == null) { dataOk = false; break; } // fiyat yoksa K/Z uydurma — bugun raporlama, sonra dene
  const cost = p.cost != null ? p.cost : p.entryPrice * p.qty;
  const val = p.qty * pr;
  const u = val - cost; unreal += u; posValue += val;
  posLines.push('• ' + s + ': giris $' + fmt(p.entryPrice) + ' -> su an $' + fmt(pr) + ' | ' + (u >= 0 ? '+' : '') + '$' + u.toFixed(2));
}
const freeUSDT = await freeUSDTbal();

// VERI EKSIKSE: gonderme, kaydetme, gunu "gonderildi" isaretleme. Sonraki dakika tekrar denenir.
// (VPN/Binance kesintisi bu dala dusuyor — 2026-07-08'de gercekten yasandi.)
if (freeUSDT == null || !dataOk) {
  return [{ json: { skipped: true, reason: 'binance_unreachable', date: dueStr } }];
}

const equity = freeUSDT + posValue;
const total = realized + unreal;
const e = v => v >= 0 ? '🟢' : '🔴';

// ---- 4) BOT SAGLIGI ---------------------------------------------------
// 4a) Calisma suresi: her tick = 1 dakika ayakta.
// DIKKAT: payda 1440 DEGIL, elimizdeki olcum penceresi. Tick dosyasi yeniyse (ilk gun) 1440'a
// bolmek uydurma dusuk yuzde uretir ve haksiz yere 🟡 basar. 6 saatten kisa gecmiste hukum verme.
const dayAgo = now - 24 * 3600000;
const recent = ticks.filter(t => t >= dayAgo).sort((a, b) => a - b);
const spanMs = recent.length ? now - recent[0] : 0;   // gercekten olctugumuz sure
const measuredMs = Math.min(spanMs, 24 * 3600000);
const upMin = recent.length;
const denomMin = Math.max(1, Math.round(measuredMs / 60000));
const coverage = Math.min(1, upMin / denomMin);
let maxGapMs = 0;                                     // bosluklari sadece olctugumuz pencerede ara
for (let i = 1; i < recent.length; i++) maxGapMs = Math.max(maxGapMs, recent[i] - recent[i - 1]);
const sinceLastTickMin = recent.length > 1 ? Math.round((now - recent[recent.length - 2]) / 60000) : null;
const uptimeKnown = measuredMs >= 6 * 3600000;        // en az 6 saatlik gecmis yoksa yuzde soyleme
const partial = uptimeKnown && measuredMs < 23 * 3600000;

// 4b) Devre kesici (trader ile ayni hesap: Istanbul gun basindan itibaren gerceklesen zarar)
const dayStart = Math.floor((now + IST) / 86400000) * 86400000 - IST;
const realizedToday = tradeLog.filter(x => x.t >= dayStart && x.side === 'SELL').reduce((s, x) => s + (x.pnlUsd || 0), 0);
const lossLimitUsd = equity * CFG.dailyLossLimitPct;
const halted = realizedToday <= -lossLimitUsd;

// 4c) Kisitlar
const nCooldown = Object.keys(state.cooldowns || {}).filter(k => (state.cooldowns[k].until || 0) > now).length;
const nNoBuy = Object.keys(state.noBuyUntil || {}).filter(k => (state.noBuyUntil[k] || 0) > now).length;
const nPending = Object.keys(state.pendingApproval || {}).length;
const nPos = Object.keys(positions).length;
const cashPct = equity > 0 ? freeUSDT / equity : 1;

// 4d) Piyasa rejimi + dip taramasi (gunde 1 kez, ~30 istek)
let regimeLine = '📉 PIYASA: (veri alinamadi)';
let scanLine = '🎯 Dip taramasi: (veri alinamadi)';
let scanErr = false;
const btc = await klines('BTCUSDT');
if (btc && btc.length >= 210) {
  const c = btc.slice(0, -1).map(x => x.c);           // kapanmis mumlar
  const e200 = ema(c, 200), last = c[c.length - 1];
  const diff = (last / e200 - 1) * 100;
  regimeLine = '📉 PIYASA: ' + (last > e200 ? 'BOGA tarafi' : 'AYI rejimi') + ' — BTC $' + last.toFixed(0) + ' vs EMA200 $' + e200.toFixed(0) + ' (%' + diff.toFixed(1) + ')';
} else scanErr = true;

const cands = [];
for (const s of watchlist) {
  const k = await klines(s);
  if (!k || k.length < 210) { scanErr = true; continue; }
  const c = k.slice(0, -1).map(x => x.c);
  const r = rsi14(c), b = pctB(c);
  cands.push({ s: s.replace('USDT', ''), r: r, b: b, sig: r <= CFG.mr.rsiMax && b <= CFG.mr.bMax });
}
if (cands.length) {
  cands.sort((a, b) => a.r - b.r);
  const sigs = cands.filter(x => x.sig);
  scanLine = '🎯 Dip taramasi: ' + sigs.length + '/' + cands.length + ' sinyal (RSI<=' + CFG.mr.rsiMax + ' & %B<=' + CFG.mr.bMax + ')';
  if (sigs.length) scanLine += '\n   SINYAL: ' + sigs.map(x => x.s + ' RSI' + x.r.toFixed(0)).join(', ');
  else scanLine += '\n   en yakin: ' + cands.slice(0, 3).map(x => x.s + ' RSI' + x.r.toFixed(0) + '/%B' + x.b.toFixed(2)).join(', ');
}

// 4e) Tek satirlik hukum. Kirmizi = para riski, sari = dikkat, yesil = normal.
const issues = [];
if (halted) issues.push('devre kesici ACIK (gunluk zarar limiti)');
if (nPos > 0 && uptimeKnown && coverage < 0.5) issues.push('acik pozisyon var ama bot 24 saatin %' + Math.round(coverage * 100) + '\'inde ayaktaydi -> stop korumasi bosluklu');
if (uptimeKnown && coverage < 0.8 && !(nPos > 0 && coverage < 0.5)) issues.push('dusuk calisma suresi (%' + Math.round(coverage * 100) + ')');
if (scanErr) issues.push('bazi piyasa verileri alinamadi');
const red = halted || (nPos > 0 && uptimeKnown && coverage < 0.5);
const verdict = red ? '🔴 DIKKAT' : (issues.length ? '🟡 IZLEMEDE' : '🟢 SAGLIKLI');

const upLine = uptimeKnown
  ? '• Calisma suresi (son ' + (measuredMs / 3600000).toFixed(0) + ' sa' + (partial ? ', kismi olcum' : '') + '): ' + (upMin / 60).toFixed(1) + ' sa ayakta (%' + Math.round(coverage * 100) + ') — en uzun bosluk ' + (maxGapMs / 3600000).toFixed(1) + ' sa'
  : '• Calisma suresi: henuz olculemiyor (tick gecmisi ' + (measuredMs / 3600000).toFixed(1) + ' sa, 6 sa gerekli)';
const tickLine = sinceLastTickMin != null ? '• Son kontrol: ' + sinceLastTickMin + ' dk once' : '• Son kontrol: ilk tur';

const healthLines = [
  '🩺 BOT DURUMU: ' + verdict,
  upLine,
  tickLine,
  '• Binance: erisim OK (fiyat + testnet hesap)',
  '• Devre kesici: ' + (halted ? 'ACIK' : 'kapali') + ' (bugun gerceklesen $' + realizedToday.toFixed(2) + ' / limit -$' + lossLimitUsd.toFixed(2) + ')',
  '• Kapasite: ' + nPos + '/' + CFG.maxPositions + ' pozisyon, nakit %' + Math.round(cashPct * 100) + ' (tampon %' + Math.round(CFG.cashBufferPct * 100) + ')',
  '• Kisitlar: ' + nCooldown + ' cooldown, ' + nNoBuy + ' noBuyUntil, ' + nPending + ' onay bekleyen',
  '• Izlenen coin: ' + watchlist.length,
];
if (issues.length) healthLines.push('⚠️ ' + issues.join('; '));

const buyLines = buys.length ? buys.map(x => '• ' + x.sym + ' al $' + fmt(x.price) + ' ($' + x.usd + ')').join('\n') : '(yeni alim yok)';
const sellLines = sells.length ? sells.map(x => '• ' + x.sym + ' sat $' + fmt(x.price) + ' | ' + (x.pnlUsd >= 0 ? '+' : '') + '$' + (x.pnlUsd || 0).toFixed(2) + ' (' + String(x.reason || '').split(' ')[0] + ')').join('\n') : '(kapatilan islem yok)';

const lateMin = Math.round((now - dueTs) / 60000);
const lateTag = lateMin > CFG.lateWarnMin ? '\n⏰ (gecikmeli — Mac uykudaydi, ' + (lateMin / 60).toFixed(1) + ' saat sonra gonderildi)' : '';

const msg = '📊 GUN SONU RAPORU — ' + dueStr + lateTag
  + '\n\nIslem sayisi: ' + todays.length + ' (' + buys.length + ' alim / ' + sells.length + ' satim)'
  + '\n\n🟢 Alimlar:\n' + buyLines
  + '\n\n📉 Kapatilanlar:\n' + sellLines
  + '\n' + e(realized) + ' Gerceklesen K/Z: $' + realized.toFixed(2)
  + '\n\n💼 Acik pozisyonlar (' + posLines.length + '):\n' + (posLines.length ? posLines.join('\n') : '(yok)')
  + '\n' + e(unreal) + ' Gerceklesmemis K/Z: $' + unreal.toFixed(2)
  + '\n\n💵 Bosta USDT: $' + freeUSDT.toFixed(2)
  + '\n🏦 Toplam varlik (pozisyon+USDT): $' + equity.toFixed(2)
  + '\n\n═══════════\n' + e(total) + ' GUNLUK K/Z (gerceklesen+acik): $' + total.toFixed(2)
  + '\n\n═══════════\n' + healthLines.join('\n')
  + '\n' + regimeLine
  + '\n' + scanLine;

// ---- 5) GONDER, SONRA KAYDET ----------------------------------------
// Sirasi onemli: once Telegram, basariliysa gecmise yaz. Ters olsa, mesaj gitmese bile
// "gonderildi" isaretlenir ve rapor sonsuza dek kaybolurdu.
const sent = await tg(msg);
if (!sent) return [{ json: { skipped: true, reason: 'telegram_failed', date: dueStr } }];

const snap = {
  date: dueStr, ts: now, lateMin: lateMin > CFG.lateWarnMin ? lateMin : 0,
  trades: todays.length, buys: buys.length, sells: sells.length,
  realized: +realized.toFixed(2), unreal: +unreal.toFixed(2),
  freeUSDT: +freeUSDT.toFixed(2), posValue: +posValue.toFixed(2), equity: +equity.toFixed(2), total: +total.toFixed(2),
  positions: Object.keys(positions),
  health: { verdict: red ? 'red' : (issues.length ? 'yellow' : 'green'), coverage: uptimeKnown ? +coverage.toFixed(3) : null, maxGapH: uptimeKnown ? +(maxGapMs / 3600000).toFixed(2) : null, halted: halted, signals: cands.filter(x => x.sig).length, scanned: cands.length, issues: issues },
};
try { fs.appendFileSync(HIST_FILE, JSON.stringify(snap) + '\n'); } catch (e) {}

return [{ json: snap }];
