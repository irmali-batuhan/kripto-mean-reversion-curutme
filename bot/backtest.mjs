// ============================================================
//  BACKTEST + STRATEJI ARAMA MOTORU — Trader v3.4 tabanli (KAPI A)
//  Canli sisteme DOKUNMAZ. Binance public klines ile calisir (host node v18+).
//
//  Kullanim:
//    node bot/backtest.mjs                 -> tum varyantlar, 4h + 1d, 90 gun
//    node bot/backtest.mjs 1h 4h 1d        -> secili TF'ler
//    DAYS=30 TOPN=25 node bot/backtest.mjs
//    FEE=0.075 node bot/backtest.mjs       -> BNB indirimli komisyon
//    SLIP=0.03 node bot/backtest.mjs       -> her yonde %0.03 slippage ekle
//    VARIANTS=BASE,REGIME node bot/backtest.mjs
//
//  KOMISYON: MARKET emir = Binance taker. Resmi VIP0 taker = %0.1 (varsayilan).
//            BNB ile ode -> %0.075. Slippage AYRI (varsayilan 0), SLIP ile eklenir.
//
//  Sinyal son KAPANMIS mumda; islem olusan mumun kapanisinda; stop/trailing mum-ici (LOW).
//  Sert stop sonrasi 1s cooldown -> sonra OTOMATIK yeniden-al (canlida /al manuel).
//  Evren = SU ANKI hacme gore top-N -> secim/survivorship yanliligi tasir.
// ============================================================

const BASE_CFG = {
  klimit: 250,
  buyTh: 0.20, sellTh: -0.20, adxMin: 20,
  stopLossPct: 10, trailActivatePct: 3, trailPct: 4,
  useAtrStop: false, atrStopMult: 2.5, atrTrailMult: 3,   // useAtrStop=true ise stop/trail ATR-bazli
  takeProfitPct: 0,                                        // 0 = kapali
  regimeFilter: false,                                     // true = sadece BTC > EMA200 iken al (SADECE momentum girisleri)
  entryMode: 'momentum',                                   // 'momentum' | 'meanrev' | 'hybrid'
  hyAdxLow: 20,                                            // hybrid: ADX < bu -> mean-reversion dali
  bollMode: 'trend', rsiMode: 'trend',                     // 'meanrev' -> skor katkisi ters cevrilir (dip-alim)
  mr: {                                                    // mean-reversion giris/cikis parametreleri
    rsiMax: 30, bMax: 0.05,                                // giris: RSI <= rsiMax VE %B <= bMax
    volMin: 0,                                             // >0 ise hacim orani en az bu olmali (kapitulasyon)
    adxMax: 999,                                           // guclu trendde bicak yakalamayi engelle (<= bu)
    exitB: 0.55, exitRsi: 55,                              // cikis hedefi: %B orta-band ustu VEYA RSI normallesti
    maxHoldBars: 12,                                       // zaman-stopu (bar)
    stopAtrMult: 2,                                        // sert stop: giris - N*ATR
    btcCrashPct: 0, btcCrashBars: 6,                       // >0 ise: BTC son N barda bu %'den fazla dustuyse MR alma
    confirm: false,                                        // true: asiri-satim ONCEKI barda + son kapanan bar YESIL (dusen bicagi tutma)
    tpAtrMult: 0                                           // >0: giris + N*ATR'de hizli kar al (mum-ici)
  },
  positionPct: 0.10, minNotional: 10, maxPositions: 10,
  cashBufferPct: 0.15, dailyLossLimitPct: 0.05,
  stopCooldownMs: 60 * 60 * 1000,
  w: { trend: 0.25, macd: 0.20, rsi: 0.15, adx: 0.15, volume: 0.10, boll: 0.10, obv: 0.05 }
};

// --- denenecek varyantlar (teshise gore) ---
const VARIANTS = {
  BASE:        {},                                                                         // mevcut canli config
  WIDE:        { stopLossPct: 12, trailActivatePct: 8, trailPct: 8 },                       // whipsaw'i azalt: genis trailing
  STRICT:      { buyTh: 0.35, adxMin: 25, trailActivatePct: 8, trailPct: 8 },               // daha az/kaliteli sinyal + genis stop
  REGIME:      { regimeFilter: true },                                                      // sadece BTC yukselis rejiminde al
  ATR:         { useAtrStop: true, atrStopMult: 2.5, atrTrailMult: 3.5, adxMin: 25 },        // ATR-bazli dinamik stop
  TP:          { takeProfitPct: 12, trailActivatePct: 8, trailPct: 8 },                     // +%12 take-profit + genis trailing
  COMBO:       { buyTh: 0.30, adxMin: 25, useAtrStop: true, atrStopMult: 3, atrTrailMult: 4, regimeFilter: true }, // hepsi bir arada
  // --- YENI: mean-reversion / rejim-uyarlamali hipotezler (ayi piyasasi icin) ---
  MR:          { entryMode: 'meanrev' },                                                     // saf dip-alim: RSI<=30 + %B<=0.05, orta-banda sat
  MR_DEEP:     { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10 } }, // daha derin asiri-satim
  MR_VOL:      { entryMode: 'meanrev', mr: { volMin: 1.5 } },                                // + kapitulasyon hacmi sart
  MR_SAFE:     { entryMode: 'meanrev', mr: { adxMax: 30, btcCrashPct: 5 } },                 // guclu dustrende / BTC cokerken alma
  MR_Q:        { entryMode: 'meanrev', mr: { rsiMax: 28, bMax: 0.02, exitB: 0.5, exitRsi: 52, maxHoldBars: 8, stopAtrMult: 1.5 } }, // hizli scalp
  HYBRID:      { entryMode: 'hybrid', buyTh: 0.30, adxMin: 25, useAtrStop: true, atrStopMult: 3, atrTrailMult: 4, regimeFilter: true, hyAdxLow: 20 }, // ADX>=25 momentum(COMBO) / ADX<20 MR
  WMR:         { bollMode: 'meanrev', rsiMode: 'meanrev', adxMin: 15 },                      // ayni skor, boll+rsi katkisi ters (dip-alim yonlu)
  MR_DS:       { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, adxMax: 30, btcCrashPct: 5, stopAtrMult: 2.5, maxHoldBars: 10 } }, // derin + guvenlik filtreleri
  MR_MID:      { entryMode: 'meanrev', mr: { rsiMax: 28, bMax: 0.03, adxMax: 32, btcCrashPct: 5, stopAtrMult: 2, maxHoldBars: 12 } }, // orta derinlik + guvenlik
  MR_SAFE_BIG: { entryMode: 'meanrev', positionPct: 0.25, maxPositions: 4, mr: { adxMax: 30, btcCrashPct: 5 } }, // MR_SAFE + buyuk pozisyon (dusuk frekansi telafi)
  MR_DEEP_C:   { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, btcCrashPct: 5 } }, // MR_DEEP + BTC-crash filtresi
  MR_DEEP_CL:  { entryMode: 'meanrev', maxNewPerBar: 2, mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, btcCrashPct: 5 } }, // + bar basina en cok 2 yeni giris (korelasyon riski)
  MR_BNC:      { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, confirm: true } },  // MR_DEEP + yesil-bar stabilizasyon teyidi
  MR_BNC2:     { entryMode: 'meanrev', maxNewPerBar: 3, mr: { rsiMax: 30, bMax: 0.05, stopAtrMult: 2.5, maxHoldBars: 12, confirm: true } }, // daha genis esik + teyit + giris limiti
  MR_TP10:     { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.0 } }, // MR_DEEP + hizli 1.0*ATR kar-al
  MR_TP15:     { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.5 } },  // MR_DEEP + 1.5*ATR kar-al  <-- ANA ADAY
  // --- HASSASIYET: MR_TP15 anahtar parametrelerini +-oynat (plato mu ucurum mu) ---
  S_RSI20:     { entryMode: 'meanrev', mr: { rsiMax: 20, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_RSI30:     { entryMode: 'meanrev', mr: { rsiMax: 30, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_B05:       { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0.05, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_B10:       { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0.10, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_TP10:      { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 1.0 } },
  S_TP20:      { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 10, tpAtrMult: 2.0 } },
  S_STOP20:    { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.0, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_STOP30:    { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 3.0, maxHoldBars: 10, tpAtrMult: 1.5 } },
  S_HOLD7:     { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 7, tpAtrMult: 1.5 } },
  S_HOLD14:    { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.5, maxHoldBars: 14, tpAtrMult: 1.5 } },
  // FINAL: MR_TP15 + SADECE siki stop 2.0*ATR degisikligi (maxNewPerBar denendi -> mid-cap'te zarar, KALDIRILDI)
  FINAL:       { entryMode: 'meanrev', mr: { rsiMax: 25, bMax: 0, stopAtrMult: 2.0, maxHoldBars: 10, tpAtrMult: 1.5 } }
};

const INTERVAL_MS = { '1h': 3600000, '4h': 14400000, '1d': 86400000 };
const TOPN = +(process.env.TOPN || 20);
const DAYS = +(process.env.DAYS || 90);
const END = +(process.env.END || 0);              // pencereyi N gun geriye kaydir (ayrik donem testi)
const DEBUG_TRADES = !!process.env.DEBUG_TRADES;  // islem dokumunu yazdir
const POOL = +(process.env.POOL || 0);            // >0: point-in-time evren modu. Bugunun top-POOL'u ADAY havuzu olur
const PITLOOK = +(process.env.PITLOOK || 30);     // pencere basinda hacim siralamasi icin geriye-bakis (gun)
const TIER = (process.env.TIER || '1-20').split('-').map(Number); // pit sira dilimi: 1-10 major, 11-30 mid-cap
const FEE = +(process.env.FEE || 0.1) / 100;      // taker, resmi %0.1
const SLIP = +(process.env.SLIP || 0) / 100;      // her yonde ek slippage
const COST = FEE + SLIP;                           // toplam yon-basi maliyet
const PUB = 'https://api.binance.com';
const EXCLUDE = /(UP|DOWN|BULL|BEAR)USDT$|^(USDC|FDUSD|TUSD|BUSD|EUR|TRY|GBP|DAI|PAX|USDP|USD1|RLUSD|AEUR)USDT$/;

// ---------- indikatorler (trader-node.js ile birebir) ----------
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

// score: KAPANMIS mum dizisi uzerinde; comp + adx + atr doner (trader score() ile birebir + atr)
function score(k, cfg) {
  const h = k.map(r => +r[2]), l = k.map(r => +r[3]), c = k.map(r => +r[4]), v = k.map(r => +r[5]);
  const price = c[c.length - 1];
  const e50 = ema(c, 50).at(-1), e200 = ema(c, 200).at(-1);
  const rsi = wilderRSI(c, 14), hist = macdHist(c), a = atr(h, l, c, 14);
  const adxr = adxDI(h, l, c, 14), b = pctB(c, 20, 2);
  const vr = v.at(-1) / sma(v.slice(-21, -1)), lc = c.at(-1) - c.at(-2);
  const cTrend = clamp((e50 - e200) / e200 * 8, -1, 1);
  const cMacd = clamp(hist / (a || price * 0.01), -1, 1);
  let cRsi;
  if (cfg.rsiMode === 'meanrev') { cRsi = clamp((50 - rsi) / 20, -1, 1); } // dusuk RSI = alim yonlu katki
  else { cRsi = clamp((rsi - 50) / 20, -1, 1); if (rsi > 78) cRsi -= (rsi - 78) / 30; cRsi = clamp(cRsi, -1, 1); }
  const cAdx = clamp((adxr.diPlus - adxr.diMinus) / 25, -1, 1) * clamp(adxr.adx / 40, 0.2, 1);
  const cVol = clamp(vr - 1, 0, 1) * sign(lc);
  const cBoll = cfg.bollMode === 'meanrev' ? clamp((0.5 - b) * 2, -1, 1) : clamp((b - 0.5) * 2, -1, 1);
  const cObv = obvSlope(c, v, 10);
  const w = cfg.w;
  const comp = w.trend * cTrend + w.macd * cMacd + w.rsi * cRsi + w.adx * cAdx + w.volume * cVol + w.boll * cBoll + w.obv * cObv;
  return { comp: +comp.toFixed(3), adx: +adxr.adx.toFixed(1), atr: a, rsi, b, vr };
}

// ---------- veri ----------
async function jget(url) { const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); }
async function getUniverse(topN) {
  const t = await jget(PUB + '/api/v3/ticker/24hr');
  return t.filter(x => x.symbol.endsWith('USDT') && !EXCLUDE.test(x.symbol) && +x.quoteVolume > 0)
    .sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, topN).map(x => x.symbol);
}
// sayfalamali kline cekimi: 1000'den fazla mum gerekiyorsa geriye dogru parca parca ceker
async function getKlines(sym, interval, total) {
  let rows = [];
  let end = Date.now();
  while (rows.length < total) {
    const lim = Math.min(1000, total - rows.length);
    const batch = await jget(PUB + '/api/v3/klines?symbol=' + sym + '&interval=' + interval + '&limit=' + lim + '&endTime=' + end);
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows = batch.concat(rows);
    end = +batch[0][0] - 1;
    if (batch.length < lim) break; // sembol tarihi bu kadar geriye gitmiyor
    if (rows.length < total) await new Promise(r => setTimeout(r, 60));
  }
  return rows;
}

// POINT-IN-TIME evren secimi: pencere BASINDA bilinebilen hacme gore sec (survivorship yanliligi YOK)
// data: aday havuzunun tum klines'i. rankTime: pencere baslangic ms. lookMs: geriye bakis penceresi.
// tier: [loRank, hiRank] 1-tabanli (orn. [1,10]=majorler, [11,30]=mid-cap). minBars: o tarihte yeterli tarih.
function pitUniverse(data, rankTime, lookMs, tier, minBars) {
  const scored = [];
  for (const sym of Object.keys(data)) {
    const rows = data[sym];
    // rankTime'dan ONCEKI mumlar (gelecege bakma yok)
    let dollarVol = 0, bars = 0, hasHistory = false;
    for (const r of rows) {
      const ot = +r[0];
      if (ot < rankTime - lookMs) { hasHistory = true; continue; } // pencere oncesi veri VAR mi
      if (ot >= rankTime) break;
      dollarVol += +r[4] * +r[5]; bars++;
    }
    // pencere basinda yeterince listelenmis + likit olmali
    if (hasHistory && bars >= minBars && dollarVol > 0) scored.push({ sym, dollarVol });
  }
  scored.sort((a, b) => b.dollarVol - a.dollarVol);
  return scored.slice(tier[0] - 1, tier[1]).map(x => x.sym);
}

// BTC rejim haritasi: her openTime icin son KAPANMIS mumda BTC > EMA200 mi
function btcRegimeMap(btcRows, klimit) {
  const map = new Map();
  for (let i = klimit; i < btcRows.length; i++) {
    const closed = btcRows.slice(i - (klimit - 1), i).map(r => +r[4]);
    const e200 = ema(closed, 200).at(-1);
    map.set(+btcRows[i][0], closed.at(-1) > e200);
  }
  return map;
}

// ---------- backtest (tek TF, tek cfg) ----------
// allowSet: verilirse SADECE bu semboller islem gorur (BTC her zaman veri/rejim icin kalir ama allowSet'te degilse alinmaz)
function runBacktest(interval, data, cfg, regimeMap, allowSet) {
  const symbols = Object.keys(data);
  const tradable = allowSet ? new Set(allowSet) : null;
  const idxMap = {}; for (const s of symbols) { idxMap[s] = new Map(); data[s].forEach((r, i) => idxMap[s].set(+r[0], i)); }
  const btcRetAt = (T) => { // BTC'nin son N bardaki % getirisi (crash filtresi icin)
    if (!data['BTCUSDT']) return null;
    const i = idxMap['BTCUSDT'].get(T);
    if (i == null || i < cfg.mr.btcCrashBars) return null;
    return (+data['BTCUSDT'][i][4] / +data['BTCUSDT'][i - cfg.mr.btcCrashBars][4] - 1) * 100;
  };
  const nowMs = Date.now() - END * 86400000;
  const testStart = nowMs - DAYS * 86400000;
  const timeSet = new Set();
  for (const s of symbols) for (const r of data[s]) { const ot = +r[0]; if (ot >= testStart && ot < nowMs) timeSet.add(ot); }
  const times = [...timeSet].sort((a, b) => a - b);

  let freeUSDT = cfg.startCapital || 1000; const START = freeUSDT;
  const positions = {}, cooldowns = {}, noBuyUntil = {};
  const trades = [];
  let peakEquity = START, maxDD = 0;
  let buys = 0, sells = 0, wins = 0, grossWin = 0, grossLoss = 0;
  const closePriceAt = (s, T) => { const i = idxMap[s].get(T); return i != null ? +data[s][i][4] : null; };

  for (const T of times) {
    // PASS 1: acik pozisyon yonetimi
    for (const sym of symbols) {
      const pos = positions[sym]; if (!pos) continue;
      const i = idxMap[sym].get(T); if (i == null || i < cfg.klimit) continue;
      const cur = data[sym][i];
      const open = +cur[1], high = +cur[2], low = +cur[3], close = +cur[4];
      const closed = data[sym].slice(i - (cfg.klimit - 1), i);
      const sc = score(closed, cfg);
      if (high > pos.peak) pos.peak = high;
      let exit = null, exitPx = null, isStop = false;
      if (pos.mode === 'MR') {
        // mean-reversion pozisyon: siki ATR stop, orta-band/RSI-normal hedefi, zaman-stopu
        pos.bars = (pos.bars || 0) + 1;
        const stopPrice = pos.entryPrice - cfg.mr.stopAtrMult * pos.atrEntry;
        const mrTp = cfg.mr.tpAtrMult ? pos.entryPrice + cfg.mr.tpAtrMult * pos.atrEntry : Infinity;
        if (low <= stopPrice) { exit = 'STOP'; exitPx = Math.min(stopPrice, open); isStop = true; }
        else if (cfg.mr.tpAtrMult && high >= mrTp) { exit = 'MR_TP'; exitPx = Math.max(mrTp, open); }
        else if (sc.b >= cfg.mr.exitB || sc.rsi >= cfg.mr.exitRsi) { exit = 'MR_TGT'; exitPx = close; }
        else if (cfg.mr.maxHoldBars && pos.bars >= cfg.mr.maxHoldBars) { exit = 'MR_TIME'; exitPx = close; }
      } else {
        const stopPrice = cfg.useAtrStop ? pos.entryPrice - cfg.atrStopMult * pos.atrEntry : pos.entryPrice * (1 - cfg.stopLossPct / 100);
        const peakGainPct = (pos.peak - pos.entryPrice) / pos.entryPrice * 100;
        const trailArmed = cfg.useAtrStop ? (pos.peak - pos.entryPrice) >= cfg.atrTrailMult * pos.atrEntry : peakGainPct >= cfg.trailActivatePct;
        const trailPrice = cfg.useAtrStop ? pos.peak - cfg.atrTrailMult * pos.atrEntry : pos.peak * (1 - cfg.trailPct / 100);
        const tpPrice = cfg.takeProfitPct ? pos.entryPrice * (1 + cfg.takeProfitPct / 100) : Infinity;
        if (low <= stopPrice) { exit = 'STOP'; exitPx = Math.min(stopPrice, open); isStop = true; }
        else if (cfg.takeProfitPct && high >= tpPrice) { exit = 'TP'; exitPx = Math.max(tpPrice, open); }
        else if (trailArmed && low <= trailPrice) { exit = 'TRAIL'; exitPx = Math.min(trailPrice, open); }
        else if (sc.comp <= cfg.sellTh) { exit = 'SIGNAL'; exitPx = close; }
      }
      if (exit) {
        const proceeds = pos.qty * exitPx * (1 - COST);
        const pnlUsd = proceeds - pos.cost;
        freeUSDT += proceeds;
        trades.push({ t: T, sym, side: 'SELL', pnlUsd, reason: exit, mode: pos.mode || 'MOM', entry: pos.entryPrice, exitPx });
        sells++; if (pnlUsd > 0) { wins++; grossWin += pnlUsd; } else grossLoss -= pnlUsd;
        delete positions[sym];
        if (isStop) cooldowns[sym] = T + cfg.stopCooldownMs; else noBuyUntil[sym] = T + INTERVAL_MS[interval];
      }
    }

    // devre kesici
    const investedCost = Object.values(positions).reduce((s, p) => s + p.cost, 0);
    const totalCap = freeUSDT + investedCost;
    const reserveUSDT = totalCap * cfg.cashBufferPct;
    const dayStart = T - 86400000;
    const realizedToday = trades.filter(x => x.side === 'SELL' && x.t >= dayStart).reduce((s, x) => s + x.pnlUsd, 0);
    const halted = realizedToday <= -cfg.dailyLossLimitPct * totalCap;
    const bullRegime = !cfg.regimeFilter || (regimeMap && regimeMap.get(T) === true); // sadece MOMENTUM girislerini kapilar
    const btcOk = !cfg.mr.btcCrashPct || btcRetAt(T) == null || btcRetAt(T) > -cfg.mr.btcCrashPct;

    // PASS 2: skor oncelikli alim (momentum) + asiri-satim dip-alim (meanrev) + hybrid
    const cands = [];
    if (!halted) for (const sym of symbols) {
      if (positions[sym]) continue;
      if (tradable && !tradable.has(sym)) continue;   // point-in-time evren disi -> alma
      const i = idxMap[sym].get(T); if (i == null || i < cfg.klimit) continue;
      if (cooldowns[sym] && T < cooldowns[sym]) continue;
      if (noBuyUntil[sym] && T < noBuyUntil[sym]) continue;
      const closed = data[sym].slice(i - (cfg.klimit - 1), i);
      const sc = score(closed, cfg);
      const close = +data[sym][i][4];
      const em = cfg.entryMode;
      const momBranch = em === 'momentum' || (em === 'hybrid' && sc.adx >= cfg.adxMin);
      const mrBranch = em === 'meanrev' || (em === 'hybrid' && sc.adx < cfg.hyAdxLow);
      if (momBranch && bullRegime && sc.comp >= cfg.buyTh && sc.adx >= cfg.adxMin) {
        cands.push({ sym, mode: 'MOM', rank: 1 + sc.comp, close, atr: sc.atr });
      } else if (mrBranch && btcOk && sc.adx <= cfg.mr.adxMax && (!cfg.mr.volMin || sc.vr >= cfg.mr.volMin)) {
        let mrSignal;
        if (cfg.mr.confirm) {
          // asiri-satim ONCEKI kapanmis barda + son kapanan bar yesil (stabilizasyon teyidi)
          const lastBar = closed[closed.length - 1];
          const green = +lastBar[4] > +lastBar[1];
          const scPrev = green ? score(closed.slice(0, -1), cfg) : null;
          mrSignal = green && scPrev && scPrev.rsi <= cfg.mr.rsiMax && scPrev.b <= cfg.mr.bMax;
          if (mrSignal) cands.push({ sym, mode: 'MR', rank: (cfg.mr.rsiMax - scPrev.rsi) / 100, close, atr: sc.atr });
        } else {
          mrSignal = sc.rsi <= cfg.mr.rsiMax && sc.b <= cfg.mr.bMax;
          if (mrSignal) cands.push({ sym, mode: 'MR', rank: (cfg.mr.rsiMax - sc.rsi) / 100, close, atr: sc.atr }); // en derin asiri-satim once
        }
      }
    }
    cands.sort((a, b) => b.rank - a.rank); // momentum adaylar (rank>1) her zaman MR adaylardan once
    let newThisBar = 0;
    for (const cand of cands) {
      if (cfg.maxNewPerBar && newThisBar >= cfg.maxNewPerBar) break;
      if (Object.keys(positions).length >= cfg.maxPositions) break;
      if (freeUSDT < cfg.minNotional) break;
      const quote = Math.min(freeUSDT, Math.max(cfg.minNotional, freeUSDT * cfg.positionPct));
      if (freeUSDT - quote < reserveUSDT) continue;
      const qty = (quote * (1 - COST)) / cand.close;
      positions[cand.sym] = { entryPrice: cand.close, qty, cost: quote, peak: cand.close, atrEntry: cand.atr, mode: cand.mode, bars: 0 };
      freeUSDT -= quote; buys++; newThisBar++;
    }

    // equity + drawdown
    let mark = freeUSDT;
    for (const s of Object.keys(positions)) { const px = closePriceAt(s, T); mark += px != null ? positions[s].qty * px : positions[s].cost; }
    if (mark > peakEquity) peakEquity = mark;
    const dd = (peakEquity - mark) / peakEquity * 100;
    if (dd > maxDD) maxDD = dd;
  }

  let finalEquity = freeUSDT;
  for (const s of Object.keys(positions)) {
    // pencere sonundaki son mumun kapanisi (END>0 iken gelecek veriye bakma)
    let last = null;
    for (let i = data[s].length - 1; i >= 0; i--) { if (+data[s][i][0] < nowMs) { last = +data[s][i][4]; break; } }
    finalEquity += positions[s].qty * (last != null ? last : positions[s].entryPrice) * (1 - COST);
  }
  if (DEBUG_TRADES) for (const tr of trades) if (tr.side === 'SELL') console.log(`    ${new Date(tr.t).toISOString().slice(0, 10)} ${tr.sym.padEnd(10)} ${tr.mode.padEnd(3)} ${tr.reason.padEnd(7)} giris ${tr.entry} cikis ${tr.exitPx.toPrecision(6)} pnl $${tr.pnlUsd.toFixed(2)}`);
  const ret = (finalEquity - START) / START * 100;
  const winRate = sells ? wins / sells * 100 : 0;
  const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  return { finalEquity, ret, buys, sells, openAtEnd: Object.keys(positions).length, winRate, maxDD, profitFactor: pf };
}

// ---------- ana ----------
const wanted = process.argv.slice(2).filter(a => INTERVAL_MS[a]);
const intervals = wanted.length ? wanted : ['4h', '1d'];
const variantNames = (process.env.VARIANTS ? process.env.VARIANTS.split(',') : Object.keys(VARIANTS)).filter(n => VARIANTS[n]);

console.log(`\n📊 BACKTEST + STRATEJI ARAMA — Trader v3.x`);
console.log(`son ${DAYS} gun | evren top ${TOPN} | komisyon %${(FEE * 100).toFixed(3)} (${FEE === 0.001 ? 'resmi VIP0 taker' : 'ozel'})${SLIP ? ' + slippage %' + (SLIP * 100).toFixed(3) : ''} /yon | baslangic $1000\n`);
// Evren secimi: SYMS=sabit liste | POOL>0=point-in-time (aday havuzu bugunun top-POOL'u, ama SIRALAMA pencere basinda) | yoksa bugunun top-TOPN
const universe = process.env.SYMS ? process.env.SYMS.split(',').map(s => s.trim().toUpperCase())
  : POOL ? await getUniverse(POOL) : await getUniverse(TOPN);
if (POOL) console.log(`POINT-IN-TIME evren: ${POOL} aday havuzu, pencere basinda ${PITLOOK}g hacme gore sira ${TIER[0]}-${TIER[1]} secilir (survivorship YOK)`);
console.log('Aday havuzu (' + universe.length + '): ' + universe.slice(0, 40).join(', ') + (universe.length > 40 ? ' ...' : '') + '\n');

const pad = (s, n) => String(s).padEnd(n);
const padR = (s, n) => String(s).padStart(n);

for (const interval of intervals) {
  const perDay = 86400000 / INTERVAL_MS[interval];
  const need = Math.ceil(BASE_CFG.klimit + (DAYS + END) * perDay + 5);
  const limit = Math.min(4000, need); // sayfalamali cekim: 4000 muma kadar
  if (need > 4000) console.log(`⚠️  ${interval}: ${DAYS}g icin ${need} mum gerekli, limit 4000 -> pencere kisaldi.`);
  const data = {};
  for (const sym of universe) {
    try { const kl = await getKlines(sym, interval, limit); if (Array.isArray(kl) && kl.length >= BASE_CFG.klimit + 2) data[sym] = kl; } catch (e) {}
    await new Promise(r => setTimeout(r, 60));
  }
  const regimeMap = data['BTCUSDT'] ? btcRegimeMap(data['BTCUSDT'], BASE_CFG.klimit) : null;

  // POINT-IN-TIME evren: pencere basinda (testStart) bilinebilen hacme gore sec
  let allowSet = null;
  if (POOL) {
    const testStart = Date.now() - (END + DAYS) * 86400000;
    const minBars = Math.floor(PITLOOK * perDay * 0.5); // en az yarisi kadar bar = pencerede zaten likit
    allowSet = pitUniverse(data, testStart, PITLOOK * 86400000, TIER, minBars);
    console.log(`   PIT evren (${allowSet.length}, sira ${TIER[0]}-${TIER[1]} @ ${new Date(testStart).toISOString().slice(0,10)}): ${allowSet.join(', ')}`);
  }

  // benchmark: BTC al-tut ayni pencerede
  let bench = null;
  if (data['BTCUSDT']) {
    const we = Date.now() - END * 86400000, ws = we - DAYS * 86400000;
    const rows = data['BTCUSDT'].filter(r => +r[0] >= ws && +r[0] < we);
    if (rows.length > 1) bench = (+rows.at(-1)[4] / +rows[0][4] - 1) * 100;
  }

  console.log('\n' + '='.repeat(84));
  console.log(`⏱  ${interval}  (${Object.keys(data).length}/${universe.length} sembol, ${DAYS} gun, net komisyon dahil)`);
  if (bench != null) console.log(`   Benchmark BTC al-tut: ${bench >= 0 ? '+' : ''}${bench.toFixed(2)}%\n`); else console.log('');
  console.log(pad('VARYANT', 10) + padR('Final $', 12) + padR('Getiri %', 11) + padR('Alım', 7) + padR('Satım', 7) + padR('İsabet %', 10) + padR('MaxDD %', 10) + padR('PF', 8));
  console.log('-'.repeat(84));
  const rows = [];
  for (const name of variantNames) {
    const v = VARIANTS[name];
    const cfg = Object.assign({}, BASE_CFG, v);
    cfg.w = Object.assign({}, BASE_CFG.w, v.w || {});   // ic objelerde derin-birlesim
    cfg.mr = Object.assign({}, BASE_CFG.mr, v.mr || {});
    const r = runBacktest(interval, data, cfg, regimeMap, allowSet);
    rows.push({ name, ...r });
    console.log(
      pad(name, 10) + padR('$' + r.finalEquity.toFixed(2), 12) +
      padR((r.ret >= 0 ? '+' : '') + r.ret.toFixed(2), 11) +
      padR(r.buys, 7) + padR(r.sells, 7) + padR(r.winRate.toFixed(1), 10) +
      padR(r.maxDD.toFixed(1), 10) + padR(r.profitFactor === Infinity ? '∞' : r.profitFactor.toFixed(2), 8)
    );
  }
  const best = [...rows].sort((a, b) => b.ret - a.ret)[0];
  console.log('-'.repeat(84));
  console.log(`🏆 ${interval} en iyi: ${best.name} -> $${best.finalEquity.toFixed(2)} (${best.ret >= 0 ? '+' : ''}${best.ret.toFixed(2)}%)`);
}

console.log('\nNOTLAR:');
console.log('- Komisyon MARKET=taker; resmi VIP0 %0.1 (FEE ile degistir; BNB indirimli %0.075). Slippage SLIP ile.');
console.log('- REGIME/COMBO: sadece BTC>EMA200 (yukselis rejimi) iken yeni alim.');
console.log('- Pozitif bir varyant CIKARSA bile: farkli pencerede walk-forward + forward-test (KAPI B) sart. Asiri-uydurmaya dikkat.\n');
