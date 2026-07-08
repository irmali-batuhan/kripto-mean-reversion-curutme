// ============================================================
//  TELEGRAM KONTROL — n8n Code node (typeVersion 2)
//  Workflow: Schedule (her 15 sn) -> BU Code node.
//  getUpdates polling (localhost -> webhook YOK). Buton callback + yazi komutu isler.
//  Ortak depo: /home/node/.n8n/bot-state.json (trader ile ayni; kilit paylasilir).
//  Komutlar: /liste  /ekle SYM  /cikar SYM  /al SYM  /iptal SYM
//  Callback data: add:SYM | rm:SYM | buy:SYM | no:SYM
//  /liste artik PORTFOY ozeti verir (pozisyon $ degeri + bosta USDT + toplam).
// ============================================================
const fs = require('fs');
const crypto = require('crypto');
const STATE_FILE = '/home/node/.n8n/bot-state.json';
const LOCK_FILE = '/home/node/.n8n/bot-lock.json';
const TG_TOKEN = $env.TELEGRAM_BOT_TOKEN, TG_CHAT = $env.TELEGRAM_CHAT_ID;
const KEY = $env.BINANCE_TESTNET_KEY, SECRET = $env.BINANCE_TESTNET_SECRET;
const BASE = 'https://testnet.binance.vision';
const PUB = 'https://api.binance.com';
const MAX = 10, LOCK_STALE = 30000;
const _http = (typeof $helpers !== 'undefined' && $helpers.httpRequest) ? $helpers.httpRequest : this.helpers.httpRequest;
const fmt = n => Number(n).toString();

const q = params => Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
async function tgApi(method, params) { return _http({ method: 'GET', url: 'https://api.telegram.org/bot' + TG_TOKEN + '/' + method + '?' + q(params), json: true }); }
async function tg(text) { try { await tgApi('sendMessage', { chat_id: TG_CHAT, text }); } catch (e) {} }
async function answer(id) { try { await tgApi('answerCallbackQuery', { callback_query_id: id }); } catch (e) {} }
const norm = s => { s = (s || '').trim().toUpperCase(); if (!s) return ''; if (!s.endsWith('USDT')) s += 'USDT'; return s; };
function signedQS(p) { const a = Object.assign({}, p, { timestamp: Date.now(), recvWindow: 5000 }); const s = Object.keys(a).map(k => k + '=' + encodeURIComponent(a[k])).join('&'); return s + '&signature=' + crypto.createHmac('sha256', SECRET).update(s).digest('hex'); }
async function acct() { return _http({ method: 'GET', url: BASE + '/api/v3/account?' + signedQS({}), headers: { 'X-MBX-APIKEY': KEY }, json: true }); }
async function priceOf(sym) { try { const r = await _http({ method: 'GET', url: PUB + '/api/v3/ticker/price?symbol=' + sym, json: true }); return parseFloat(r.price); } catch (e) { return null; } }

// portfoy ozeti mesaji uretir (network cagrilari icerir)
async function portfolioMsg(state) {
  let freeUSDT = 0;
  try { const a = await acct(); for (const b of a.balances) if (b.asset === 'USDT') freeUSDT = parseFloat(b.free); } catch (e) {}
  const pk = Object.keys(state.positions);
  const lines = []; let posTotal = 0;
  for (const s of pk) {
    const pr = await priceOf(s);
    const val = pr != null ? state.positions[s].qty * pr : 0;
    posTotal += val;
    const pnl = pr != null ? ((pr - state.positions[s].entryPrice) / state.positions[s].entryPrice * 100) : 0;
    lines.push('• ' + s + ': ' + fmt(state.positions[s].qty) + ' ≈ $' + val.toFixed(2) + ' (%' + pnl.toFixed(1) + ')');
  }
  const total = posTotal + freeUSDT;
  const wl = state.watchlist.length ? state.watchlist.join(', ') : '(bos)';
  const cd = Object.keys(state.cooldowns);
  return '📊 PORTFOY\n'
    + (lines.length ? ('💼 Pozisyonlar:\n' + lines.join('\n') + '\nPozisyon toplami: $' + posTotal.toFixed(2)) : '💼 Pozisyon: yok')
    + '\n💵 Bosta USDT: $' + freeUSDT.toFixed(2)
    + '\n🟰 Toplam varlik: $' + total.toFixed(2)
    + '\n\n📋 Takip listesi: ' + wl
    + (cd.length ? ('\n⏳ Cooldown: ' + cd.join(', ')) : '');
}

// kilit (trader ile ayni dosya)
try { const lk = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); if (Date.now() - lk.ts < LOCK_STALE) return [{ json: { note: 'locked_skip' } }]; } catch (e) {}
fs.writeFileSync(LOCK_FILE, JSON.stringify({ ts: Date.now() }));

let state; try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { state = {}; }
state.watchlist = state.watchlist || [];
state.positions = state.positions || {};
state.cooldowns = state.cooldowns || {};
state.pendingApproval = state.pendingApproval || {};
state.tgOffset = state.tgOffset || 0;

let updates;
try { updates = await tgApi('getUpdates', { offset: state.tgOffset, timeout: 0 }); }
catch (e) { try { fs.unlinkSync(LOCK_FILE); } catch (_) {} return [{ json: { error: 'getUpdates_failed' } }]; }

const replies = [];
const results = [];
if (updates && updates.ok) {
  for (const u of updates.result) {
    state.tgOffset = Math.max(state.tgOffset, u.update_id + 1);
    // GUVENLIK: sadece yetkili kullanici (TELEGRAM_CHAT_ID) komut/buton isleyebilir.
    // Ozel sohbette from.id == chat.id == kullanici id'si. Yabanci update sessizce atlanir.
    const fromId = (u.message && u.message.from && u.message.from.id)
      || (u.callback_query && u.callback_query.from && u.callback_query.from.id) || null;
    if (String(fromId) !== String(TG_CHAT)) {
      if (u.callback_query) { try { await answer(u.callback_query.id); } catch (e) {} }
      results.push({ json: { update_id: u.update_id, op: 'unauthorized', fromId } });
      continue;
    }
    let op = '', sym = '', cqId = null;
    if (u.callback_query) {
      cqId = u.callback_query.id;
      const d = u.callback_query.data || ''; const idx = d.indexOf(':');
      op = idx >= 0 ? d.slice(0, idx) : d; sym = idx >= 0 ? d.slice(idx + 1) : '';
    } else if (u.message && u.message.text) {
      const parts = u.message.text.trim().split(' ').filter(Boolean);
      const cmd = (parts[0] || '').toLowerCase();
      if (cmd === '/liste' || cmd === '/durum') op = 'list';
      else if (cmd === '/ekle') { op = 'add'; sym = parts[1]; }
      else if (cmd === '/cikar') { op = 'rm'; sym = parts[1]; }
      else if (cmd === '/al') { op = 'buy'; sym = parts[1]; }
      else if (cmd === '/iptal') { op = 'no'; sym = parts[1]; }
      else if (cmd === '/start') op = 'start';
    }
    if (op !== 'list' && op !== 'start' && op !== '') sym = norm(sym);

    let msg = '';
    if (op === 'list') {
      msg = await portfolioMsg(state);
    } else if (op === 'start') {
      msg = '🤖 Kripto bot hazir.\nKomutlar:\n/liste - portfoy + durum\n/ekle SYM - takibe ekle\n/cikar SYM - cikar\n/al SYM - stop sonrasi tekrar al';
    } else if (op === 'add') {
      if (!sym) msg = 'Kullanim: /ekle SUIUSDT';
      else if (state.watchlist.indexOf(sym) >= 0) msg = 'ℹ️ ' + sym + ' zaten listede.';
      else if (state.watchlist.length >= MAX) msg = '⚠️ Liste dolu (max ' + MAX + ').';
      else { state.watchlist.push(sym); delete state.cooldowns[sym]; delete state.pendingApproval[sym]; msg = '✅ ' + sym + ' takip listesine eklendi.'; }
    } else if (op === 'rm') {
      const i = state.watchlist.indexOf(sym);
      if (i >= 0) { state.watchlist.splice(i, 1); msg = '🗑️ ' + sym + ' takipten cikarildi.' + (state.positions[sym] ? ' (Acik pozisyon satista yonetilecek.)' : ''); }
      else msg = 'ℹ️ ' + sym + ' listede degil.';
    } else if (op === 'buy') {
      delete state.cooldowns[sym]; delete state.pendingApproval[sym];
      if (state.watchlist.indexOf(sym) < 0) state.watchlist.push(sym);
      msg = '✅ ' + sym + ' tekrar alim onaylandi (skor uygunsa alinacak).';
    } else if (op === 'no') {
      delete state.cooldowns[sym]; delete state.pendingApproval[sym];
      const i = state.watchlist.indexOf(sym); if (i >= 0) state.watchlist.splice(i, 1);
      msg = '👍 ' + sym + ' takibe alinmadi.';
    }
    if (cqId) await answer(cqId);
    if (msg) replies.push(msg);
    results.push({ json: { update_id: u.update_id, op, sym } });
  }
}

fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
try { fs.unlinkSync(LOCK_FILE); } catch (e) {}
for (const m of replies) await tg(m);
if (results.length === 0) results.push({ json: { note: 'yeni mesaj yok' } });
return results;
