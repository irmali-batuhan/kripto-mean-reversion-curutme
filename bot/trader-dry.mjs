// ============================================================
//  AL-SAT MOTORU — KURU ÇALIŞTIRMA (karar mantığı, EMİR YOK)
//  Takip listesindeki coinleri skorlar, testnet bakiyeni okur,
//  hysteresis ile "AL / SAT / TUT" kararını gösterir. Emir göndermez.
// ============================================================
import crypto from 'crypto';

const KEY = process.env.BINANCE_TESTNET_KEY;
const SECRET = process.env.BINANCE_TESTNET_SECRET;
const BASE = 'https://testnet.binance.vision';

const CFG = {
  interval: '1h', klimit: 300,
  buyTh: 0.20, sellTh: -0.20,      // hysteresis: al>+0.2, sat<-0.2, arası TUT
  positionPct: 0.10,               // her alımda free USDT'nin %10'u
  minNotional: 10,                 // min emir büyüklüğü (USDT)
  w: { trend: 0.25, macd: 0.20, rsi: 0.15, adx: 0.15, volume: 0.10, boll: 0.10, obv: 0.05 }
};

// --- örnek takip listesi (DataTable yerine test için) ---
const WATCHLIST = ['BELUSDT', 'AAVEUSDT', 'XRPUSDT', 'FETUSDT', 'SYNUSDT'];

// ---------- indikatörler (score-engine ile aynı) ----------
const sma = a => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sign = v => (v > 0 ? 1 : v < 0 ? -1 : 0);
function ema(vals, p) { const k = 2 / (p + 1); let e = sma(vals.slice(0, p)); const o = new Array(p - 1).fill(null); o.push(e); for (let i = p; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); o.push(e); } return o; }
function wilderRSI(c, p) { if (c.length < p + 1) return null; let g = 0, l = 0; for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; } let ag = g / p, al = l / p; for (let i = p + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; ag = (ag * (p - 1) + (d > 0 ? d : 0)) / p; al = (al * (p - 1) + (d < 0 ? -d : 0)) / p; } if (al === 0) return 100; return 100 - 100 / (1 + ag / al); }
function macdHist(c) { const f = ema(c, 12), s = ema(c, 26); const m = c.map((_, i) => (f[i] != null && s[i] != null) ? f[i] - s[i] : null).filter(v => v != null); const sg = ema(m, 9); return m[m.length - 1] - sg[sg.length - 1]; }
function pctB(c, p = 20, mu = 2) { const s = c.slice(-p), m = sma(s), sd = Math.sqrt(sma(s.map(x => (x - m) ** 2))); const u = m + mu * sd, lo = m - mu * sd, pr = c[c.length - 1]; return u === lo ? 0.5 : (pr - lo) / (u - lo); }
function atr(h, l, c, p = 14) { const tr = []; for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); let a = sma(tr.slice(0, p)); for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p; return a; }
function adxDI(h, l, c, p = 14) { const pd = [], md = [], tr = []; for (let i = 1; i < c.length; i++) { const up = h[i] - h[i - 1], dn = l[i - 1] - l[i]; pd.push(up > dn && up > 0 ? up : 0); md.push(dn > up && dn > 0 ? dn : 0); tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]))); } const wl = a => { let s = a.slice(0, p).reduce((x, y) => x + y, 0); const o = [s]; for (let i = p; i < a.length; i++) { s = s - s / p + a[i]; o.push(s); } return o; }; const t = wl(tr), P = wl(pd), M = wl(md); const dip = [], dim = [], dx = []; for (let i = 0; i < t.length; i++) { const a = 100 * P[i] / t[i], b = 100 * M[i] / t[i]; dip.push(a); dim.push(b); dx.push(100 * Math.abs(a - b) / (a + b || 1)); } let adx = sma(dx.slice(0, p)); for (let i = p; i < dx.length; i++) adx = (adx * (p - 1) + dx[i]) / p; return { adx, diPlus: dip[dip.length - 1], diMinus: dim[dim.length - 1] }; }
function obvSlope(c, v, look = 10) { const o = [0]; for (let i = 1; i < c.length; i++) o.push(o[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0)); const s = o.slice(-look), n = s.length, xs = [...Array(n).keys()], mx = sma(xs), my = sma(s); let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (s[i] - my); den += (xs[i] - mx) ** 2; } const sl = den ? num / den : 0; return clamp(sl / (Math.abs(my) || 1) * 3, -1, 1); }

function score(kl) {
  const k = kl.slice(0, kl.length - 1);
  const h = k.map(r => +r[2]), l = k.map(r => +r[3]), c = k.map(r => +r[4]), v = k.map(r => +r[5]);
  const price = c[c.length - 1];
  const e50 = ema(c, 50).at(-1), e200 = ema(c, 200).at(-1);
  const rsi = wilderRSI(c, 14), hist = macdHist(c), a = atr(h, l, c, 14);
  const { adx, diPlus, diMinus } = adxDI(h, l, c, 14), b = pctB(c, 20, 2);
  const vr = v.at(-1) / sma(v.slice(-21, -1)), lc = c.at(-1) - c.at(-2);
  const cTrend = clamp((e50 - e200) / e200 * 8, -1, 1);
  const cMacd = clamp(hist / (a || price * 0.01), -1, 1);
  let cRsi = clamp((rsi - 50) / 20, -1, 1); if (rsi > 78) cRsi -= (rsi - 78) / 30; cRsi = clamp(cRsi, -1, 1);
  const cAdx = clamp((diPlus - diMinus) / 25, -1, 1) * clamp(adx / 40, 0.2, 1);
  const cVol = clamp(vr - 1, 0, 1) * sign(lc);
  const cBoll = clamp((b - 0.5) * 2, -1, 1);
  const cObv = obvSlope(c, v, 10);
  const w = CFG.w;
  const comp = w.trend * cTrend + w.macd * cMacd + w.rsi * cRsi + w.adx * cAdx + w.volume * cVol + w.boll * cBoll + w.obv * cObv;
  return { price, comp: +comp.toFixed(3) };
}

async function signedGET(path, params = {}) {
  const qs = new URLSearchParams({ ...params, timestamp: Date.now(), recvWindow: 5000 }).toString();
  const sig = crypto.createHmac('sha256', SECRET).update(qs).digest('hex');
  const r = await fetch(`${BASE}${path}?${qs}&signature=${sig}`, { headers: { 'X-MBX-APIKEY': KEY } });
  return r.json();
}

// ---------- ana akış ----------
const acct = await signedGET('/api/v3/account');
const bal = {};
for (const b of acct.balances) bal[b.asset] = parseFloat(b.free);
const freeUSDT = bal.USDT || 0;
console.log(`Free USDT: ${freeUSDT.toFixed(2)}   |  alım büyüklüğü (%10): ${(freeUSDT * CFG.positionPct).toFixed(2)} USDT\n`);
console.log('COIN       SKOR    ELDE(coin)     ELDE(USDT)   KARAR');
console.log('-'.repeat(66));

for (const sym of WATCHLIST) {
  const kl = await (await fetch(`https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${CFG.interval}&limit=${CFG.klimit}`)).json();
  const { price, comp } = score(kl);
  const base = sym.replace('USDT', '');
  const holdQty = bal[base] || 0;
  const holdVal = holdQty * price;
  const holding = holdVal >= CFG.minNotional;

  let decision;
  if (comp >= CFG.buyTh && !holding && freeUSDT >= CFG.minNotional) {
    const q = Math.max(CFG.minNotional, freeUSDT * CFG.positionPct);
    decision = `🟢 AL  (~${q.toFixed(2)} USDT)`;
  } else if (comp <= CFG.sellTh && holding) {
    decision = `🔴 SAT (${holdQty} ${base} ≈ ${holdVal.toFixed(2)} USDT)`;
  } else if (comp >= CFG.buyTh && holding) {
    decision = `⚪ TUT (zaten elde, skor iyi)`;
  } else {
    decision = `⚪ TUT (nötr bölge)`;
  }
  console.log(`${sym.padEnd(11)}${comp.toFixed(3).padEnd(8)}${String(holdQty).padEnd(15)}${holdVal.toFixed(2).padEnd(13)}${decision}`);
}
console.log('\n(KURU çalıştırma — hiçbir emir gönderilmedi. Karar mantığı + hysteresis testi.)');
console.log('NOT: Testnet faucet hesabı çoğu coini önceden dolu verdiği için "ELDE" değerleri yüksek çıkabilir.');
