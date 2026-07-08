// ============================================================
//  BİLEŞİK İNDİKATÖR SKOR MOTORU — v1 (kuru çalıştırma, EMİR YOK)
//  Binance public veriyle çalışır. Her coine -1..+1 arası skor verir.
//  Skor bileşenleri şeffaf gösterilir ki ağırlıkları beraber ayarlayalım.
// ============================================================

const CONFIG = {
  interval: '1h',
  klimit: 300,          // EMA200 ısınması için bol veri
  topN: 40,             // hacme göre ilk N USDT paritesi taranır
  // --- indikatör ağırlıkları (toplam ~1.0) — BUNLARI BERABER AYARLAYACAĞIZ
  w: {
    trend:  0.25,   // EMA50 vs EMA200
    macd:   0.20,   // MACD histogram
    rsi:    0.15,   // RSI14
    adx:    0.15,   // DI+/- yönü (ADX gücüyle)
    volume: 0.10,   // hacim teyidi (yönlü)
    boll:   0.10,   // Bollinger %B (ucuzluk/pahalılık)
    obv:    0.05    // OBV eğimi
  },
  // --- karar eşikleri
  strongBuy: 0.50, buy: 0.20, sell: -0.20, strongSell: -0.50
};

// ---------- indikatör yardımcıları ----------
const sma = a => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sign = v => (v > 0 ? 1 : v < 0 ? -1 : 0);

function ema(vals, period) {
  const k = 2 / (period + 1);
  let e = sma(vals.slice(0, period));
  const out = new Array(period - 1).fill(null);
  out.push(e);
  for (let i = period; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out.push(e); }
  return out; // aynı uzunlukta, baş kısım null
}

function wilderRSI(closes, period) {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) gain += d; else loss -= d; }
  let ag = gain / period, al = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (al === 0) return 100;
  return 100 - 100 / (1 + ag / al);
}

function macdHist(closes) {
  const f = ema(closes, 12), s = ema(closes, 26);
  const macdLine = closes.map((_, i) => (f[i] != null && s[i] != null) ? f[i] - s[i] : null);
  const valid = macdLine.filter(v => v != null);
  const sig = ema(valid, 9);
  const lastMacd = valid[valid.length - 1];
  const lastSig = sig[sig.length - 1];
  return lastMacd - lastSig; // histogram (son)
}

function bollingerPctB(closes, period = 20, mult = 2) {
  const seg = closes.slice(-period);
  const m = sma(seg);
  const sd = Math.sqrt(sma(seg.map(x => (x - m) ** 2)));
  const upper = m + mult * sd, lower = m - mult * sd;
  const price = closes[closes.length - 1];
  if (upper === lower) return 0.5;
  return (price - lower) / (upper - lower);
}

function atr(highs, lows, closes, period = 14) {
  const tr = [];
  for (let i = 1; i < closes.length; i++) {
    tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  }
  let a = sma(tr.slice(0, period));
  for (let i = period; i < tr.length; i++) a = (a * (period - 1) + tr[i]) / period;
  return a;
}

function adxDI(highs, lows, closes, period = 14) {
  const len = closes.length;
  const plusDM = [], minusDM = [], tr = [];
  for (let i = 1; i < len; i++) {
    const up = highs[i] - highs[i - 1], dn = lows[i - 1] - lows[i];
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  }
  const wilder = arr => { let s = arr.slice(0, period).reduce((x, y) => x + y, 0); const o = [s]; for (let i = period; i < arr.length; i++) { s = s - s / period + arr[i]; o.push(s); } return o; };
  const trS = wilder(tr), pS = wilder(plusDM), mS = wilder(minusDM);
  const diPlus = [], diMinus = [], dx = [];
  for (let i = 0; i < trS.length; i++) {
    const dp = 100 * pS[i] / trS[i], dm = 100 * mS[i] / trS[i];
    diPlus.push(dp); diMinus.push(dm);
    dx.push(100 * Math.abs(dp - dm) / (dp + dm || 1));
  }
  let adx = sma(dx.slice(0, period));
  for (let i = period; i < dx.length; i++) adx = (adx * (period - 1) + dx[i]) / period;
  return { adx, diPlus: diPlus[diPlus.length - 1], diMinus: diMinus[diMinus.length - 1] };
}

function obvSlope(closes, vols, look = 10) {
  const obv = [0];
  for (let i = 1; i < closes.length; i++) obv.push(obv[i - 1] + (closes[i] > closes[i - 1] ? vols[i] : closes[i] < closes[i - 1] ? -vols[i] : 0));
  const seg = obv.slice(-look);
  const n = seg.length, xs = [...Array(n).keys()];
  const mx = sma(xs), my = sma(seg);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (seg[i] - my); den += (xs[i] - mx) ** 2; }
  const slope = den ? num / den : 0;
  const scale = Math.abs(my) || 1;
  return clamp(slope / scale * 3, -1, 1); // normalize edilmiş eğim (yumuşatıldı)
}

// ---------- tek coin skorla ----------
function scoreSymbol(kl) {
  // son mum HENÜZ kapanmadı → onu dışla
  const k = kl.slice(0, kl.length - 1);
  const highs = k.map(r => +r[2]), lows = k.map(r => +r[3]), closes = k.map(r => +r[4]), vols = k.map(r => +r[5]);
  const price = closes[closes.length - 1];

  const ema50 = ema(closes, 50), ema200 = ema(closes, 200);
  const e50 = ema50[ema50.length - 1], e200 = ema200[ema200.length - 1];
  const rsi = wilderRSI(closes, 14);
  const hist = macdHist(closes);
  const a = atr(highs, lows, closes, 14);
  const { adx, diPlus, diMinus } = adxDI(highs, lows, closes, 14);
  const pctB = bollingerPctB(closes, 20, 2);
  const volRatio = vols[vols.length - 1] / sma(vols.slice(-21, -1));
  const lastChg = closes[closes.length - 1] - closes[closes.length - 2];

  // --- bileşen skorları (-1..+1) ---
  const cTrend = clamp((e50 - e200) / e200 * 8, -1, 1);   // daha kademeli
  const cMacd  = clamp(hist / (a || price * 0.01), -1, 1);
  let   cRsi   = clamp((rsi - 50) / 20, -1, 1);
  if (rsi > 78) cRsi -= (rsi - 78) / 30;      // sadece AŞIRI aşırı alımda hafif ceza
  cRsi = clamp(cRsi, -1, 1);
  const cAdx   = clamp((diPlus - diMinus) / 25, -1, 1) * clamp(adx / 40, 0.2, 1);
  const cVol   = clamp(volRatio - 1, 0, 1) * sign(lastChg);
  const cBoll  = clamp((pctB - 0.5) * 2, -1, 1);   // trend teyidi: üst yarıda + , alt yarıda -
  const cObv   = obvSlope(closes, vols, 10);

  const w = CONFIG.w;
  const composite =
    w.trend * cTrend + w.macd * cMacd + w.rsi * cRsi + w.adx * cAdx +
    w.volume * cVol + w.boll * cBoll + w.obv * cObv;

  let action = 'NÖTR';
  if (composite >= CONFIG.strongBuy) action = 'GÜÇLÜ AL';
  else if (composite >= CONFIG.buy) action = 'AL';
  else if (composite <= CONFIG.strongSell) action = 'GÜÇLÜ SAT';
  else if (composite <= CONFIG.sell) action = 'SAT';

  return {
    price, composite: +composite.toFixed(3), action,
    parts: { trend: +cTrend.toFixed(2), macd: +cMacd.toFixed(2), rsi: +cRsi.toFixed(2), adx: +cAdx.toFixed(2), vol: +cVol.toFixed(2), boll: +cBoll.toFixed(2), obv: +cObv.toFixed(2) },
    raw: { rsi: rsi == null ? null : +rsi.toFixed(1), adx: +adx.toFixed(1) }
  };
}

// ---------- evren: hacme göre top N USDT paritesi ----------
const EXCLUDE = /(UP|DOWN|BULL|BEAR)USDT$|^(USDC|FDUSD|TUSD|BUSD|EUR|TRY|DAI)USDT$/;
const tickers = await (await fetch('https://api.binance.com/api/v3/ticker/24hr')).json();
const universe = tickers
  .filter(t => t.symbol.endsWith('USDT') && !EXCLUDE.test(t.symbol) && +t.quoteVolume > 0)
  .sort((a, b) => +b.quoteVolume - +a.quoteVolume)
  .slice(0, CONFIG.topN)
  .map(t => t.symbol);

console.log(`Taranan evren: hacme göre ilk ${universe.length} USDT paritesi (${CONFIG.interval})\n`);

const rows = [];
for (const sym of universe) {
  try {
    const kl = await (await fetch(`https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${CONFIG.interval}&limit=${CONFIG.klimit}`)).json();
    if (!Array.isArray(kl) || kl.length < 210) continue;
    rows.push({ sym, ...scoreSymbol(kl) });
  } catch (e) { /* atla */ }
}
rows.sort((a, b) => b.composite - a.composite);

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('COIN', 11) + pad('SKOR', 8) + pad('KARAR', 11) + pad('trend', 7) + pad('macd', 7) + pad('rsi', 7) + pad('adx', 7) + pad('vol', 7) + pad('boll', 7) + pad('obv', 7));
console.log('-'.repeat(88));
for (const r of rows) {
  console.log(
    pad(r.sym, 11) + pad(r.composite.toFixed(3), 8) + pad(r.action, 11) +
    pad(r.parts.trend, 7) + pad(r.parts.macd, 7) + pad(r.parts.rsi, 7) + pad(r.parts.adx, 7) +
    pad(r.parts.vol, 7) + pad(r.parts.boll, 7) + pad(r.parts.obv, 7)
  );
}
console.log('\n(Kuru çalıştırma — hiçbir emir gönderilmedi. Ağırlıklar CONFIG.w içinde, beraber ayarlayacağız.)');
