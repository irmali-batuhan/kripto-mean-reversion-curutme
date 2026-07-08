> ## ⚠️ BU PLAN TERK EDİLDİ (2026-07-08)
>
> Bu belge, botu gerçek paraya taşımak için yazılmış bir plandı. **Uygulanmadı ve uygulanmayacak.**
>
> Sebep: aşağıdaki **KAPI A**, planın yazıldığı gün geçilmiş sayılmıştı — oysa hiç doğru koşulmamıştı.
> 2026-07-08'de beş ayrık yıllık pencerede walk-forward yapıldığında strateji **CAGR %2,81** verdi;
> BTC al-tut %12,75, USD risksiz faiz ~%4-5. Yani kapı hiç geçilmemişti.
>
> Daha derin hata: **KAPI A'nın tanımı yanlıştı.** "Komisyon sonrası pozitif getiri" yetersiz bir eşiktir.
> Doğrusu: *risksiz faizi yenmek* ve *istatistiksel olarak anlamlı olmak*. (n=5 pencere, 115 işlem, t≈1,55 →
> getiri sıfırdan ayırt edilemiyor.)
>
> Belge **tarihsel kayıt** ve **bilinen açıklar listesi** (S1-S12) olarak duruyor. Ayrıntı: [`../README.md`](../README.md).

---

# GERÇEK PARA YOL HARİTASI (2026-07-06) — *terk edildi*

Amaç: testnet'te çalışan botu, **gerçek parayla güvenle** çalışır hale getirmek.
İlke: **her faz bir karar kapısıyla biter; kapı geçilmeden para (veya daha çok para) girmez.**

## Karar kapıları
- **KAPI A (Faz 0 sonu):** Backtest, %0.1 komisyon + slippage payı DÜŞÜLDÜKTEN sonra pozitif getiri + kabul edilebilir max drawdown göstermeli. Göstermiyorsa gerçek para YOK → strateji revizyonu.
- **KAPI B (Faz 1-2 sonu):** Seçilen TF ile 2-4 hafta testnet forward-test, backtest beklentisiyle tutarlı olmalı (işlem sıklığı, isabet, K/Z dağılımı).
- **KAPI C (Faz 3 içi):** Küçük gerçek parayla ($100-300) 1 ay: gerçekleşen slippage+komisyon, backtest varsayımlarıyla uyumluysa sermaye kademeli artar; değilse geri testnet'e.

Gerçekçi beklenti: retail botların çoğu komisyon+slippage sonrası kaybeder. 1h'de tur başına ~%0.2 maliyet ayda 60 işlemle ~%12 eder — 4h sezgisinin matematiksel nedeni bu. Kapılar pazarlıksız.

---

## FAZ 0 — Kanıt: Backtest motoru (para koymadan) 🎯 SIRADAKİ
Ayrı host script (node), canlı sisteme dokunmaz. Binance public klines, geçmiş ~1-3 ay.

- [ ] **B1. Backtest çekirdeği:** Trader v3.4 mantığı birebir (7-indikatör skor, comp≥+0.20 & ADX≥20 al, trailing +%3/−%4, sert stop −%10, kapanmış-mum sinyal, %10 pozisyon, max 10, nakit tampon %15, devre kesici −%5). 1000 USD başlangıç. **Komisyon %0.1/işlem + slippage payı %0.05** dahil.
- [ ] **B2. TF kıyası:** Aynı motoru **1h / 4h / 1g** için ayrı çalıştır. Metrikler: final $, getiri %, işlem sayısı, isabet, profit factor, max drawdown. Kazanan TF'yi seç (kullanıcı sezgisi: 4h).
- [ ] **B3. Varyant testleri (aynı koşumda ucuz):** (a) **BTC rejim filtresi** (BTC EMA50 altındayken alt-coin alma — 10 alt pozisyon aslında tek BTC-beta bahsi), (b) üst-TF trend teyidi, (c) eşik/ağırlık küçük taraması. Değer katanı Trader'a taşı.
- [ ] **B4. TF kararına göre Trader+Radar `CFG.interval` değişimi.** DİKKAT: `trader-node.js:86` ve `:148`'de mum-sonu hesabı **3600000 hardcoded** — TF değişirse burası da parametrik olmalı (`intervalMs`).

## FAZ 1 — Sertleştirme: kod gerçek-para kalitesine (testnet'te yapılır, hemen başlanabilir)
Bugünkü kod incelemesinin bulguları. Sıra ≈ önem sırası.

- [ ] **S1. 🔴 GÜVENLİK AÇIĞI — Telegram komutları kimlik doğrulamasız (5 dk, HEMEN):** `control-node.js:73-118` gelen update'in KİMDEN geldiğine hiç bakmıyor. Botun kullanıcı adını bulan HERKES `/cikar`, `/al`, `/ekle` çalıştırabilir. Fix: `u.message.chat.id != $env.TELEGRAM_CHAT_ID` (ve callback'te `u.callback_query.from.id`) ise yok say.
- [ ] **S2. 🔴 State yazımı atomik değil + bozuk state'te sessiz sıfırlama:** `trader-node.js:184` doğrudan `writeFileSync`; yazım ortasında container ölürse dosya yarım kalır → `:95`'teki `catch → state = {}` **tüm pozisyonları unutur, stop-loss'suz kalırlar.** Fix: tmp dosyaya yaz + `renameSync` (atomik); parse hatasında boş state ile DEVAM ETME → HALT + Telegram alarm; günlük state yedeği; ayrıca **append-only `trade-history.jsonl`** (tradeLog 500 kayıtta kırpılıyor `:183` — kalıcı denetim/vergi izi yok).
- [ ] **S3. 🔴 Sessiz bağlantı ölümü = korumasız pozisyonlar:** VPN/ağ düşünce `klines_failed` (`trader-node.js:113`) ve `account_failed` (`:104`) sadece results'a yazılıyor — **kullanıcıya haber yok, stop-loss fiilen devre dışı.** Fix: N ardışık başarısız tick'te "⚠️ POZİSYONLAR KORUNAMIYOR" alarmı; 429/418 (rate-limit/IP-ban) yanıtında backoff + alarm.
- [ ] **S4. 🟠 Dead-man switch:** n8n/Docker/Mac ölürse hiçbir şey haber vermez (Error workflow "hiç çalışmama"yı yakalayamaz). Fix: her tick dış heartbeat ping (ör. healthchecks.io ücretsiz; X dk ping yok → bildirim). Mac uykusu da aynı sınıf → kalıcı çözüm Faz 2 VPS.
- [ ] **S5. 🟠 Mutabakat (reconciliation) + emir idempotency:** Emir gerçekleşip state yazılamadan süreç ölürse borsa↔state ayrışır. Fix: tick başında `balances` vs `state.positions` kıyası, uyuşmazlıkta alarm + o sembolde güvenli mod; emirlere `newClientOrderId` (retry'da çift emir önlenir).
- [ ] **S6. 🟠 Satışta partial-fill/EXPIRED guard yok:** `trader-node.js:76-84` `executedQty` kontrol edilmeden pozisyon siliniyor — satış dolmadıysa coin elde ama bot unuttu. Fix: alımdaki `BUY_EMPTY` (`:174`) benzeri guard; kısmi dolumda kalan qty ile pozisyonu güncelle.
- [ ] **S7. 🟠 Panik komutları:** `/durdur` (tüm pozisyonları piyasadan kapat + trading halt), `/devam`, `/sat SYM` (tek pozisyonu elle kapat). Gerçek parada uzaktan acil fren şart.
- [ ] **S8. 🟡 Komisyon-farkında muhasebe:** Testnet fee 0; gerçekte %0.1. Alım fee'si base-asset'ten kesilir → eldeki miktar `executedQty`'den az (satış tarafı `Math.min(qty, balance)` ile zaten korunuyor ✓) ama **K/Z brüt hesaplanıyor**. Fix: MARKET yanıtındaki `fills[].commission` ile net qty + net K/Z; opsiyon: BNB bakiyesi + BNB fee discount (%25).
- [ ] **S9. 🟡 Exchange filtreleri gerçeğe göre:** `CFG.minNotional:10` sabit (`trader-node.js:23`) — gerçekte NOTIONAL sembol bazlı değişir → exchangeInfo'dan oku. Satışta floor sonrası qty 0 / notional-altı kalırsa emir atma → "dust bırakıldı" notu.
- [ ] **S10. 🟡 Slippage/likidite koruması:** MARKET emir + orderbook kontrolü yok; VANRY/BEL gibi düşük likiditede gerçek parada spread yer. Fix: alım öncesi `bookTicker` spread kontrolü (> ~%0.3 ise alma), watchlist'e giren coin için min 24h hacim eşiği, fill sonrası gerçekleşen slippage'ı logla + eşik aşımında alarm. (Radar top-40 hacim zaten likit tarıyor ✓; `/ekle` ile gelen keyfi coin korumasız.)
- [ ] **S11. 🟢 Kilit + tick süresi:** Kilit read-check-write atomik değil (`trader-node.js:92-93`, `{flag:'wx'}` ile atomik olur); 10 coin sıralı klines tick'i 10-30sn sürebilir → 30sn stale sınırına dayanıyor, eşzamanlı state ezmesi mümkün. Fix: klines'ı `Promise.all` ile paralel çek (tick ~2-3sn'ye iner; rate limit'e de iyi: skor zaten sadece mum kapanınca değişir — tick'te yalnız fiyat çekip skoru mum başına cache'lemek 10× istek azaltır).
- [ ] **S12. 🟢 Saat senkronu:** `recvWindow:5000`; Mac saati kayarsa -1021 → emir atamama. Fix: `/api/v3/time` ile offset hesapla, timestamp'e ekle.

## FAZ 2 — Altyapı: 7/24 güvenilir çalışma
- [ ] **A1. VPS'e taşıma (yurtdışı, ör. Hetzner ~€5/ay):** Tek hamlede üç kırılganlık çözülür: VPN zorunluluğu (Turkcell engeli), Mac uyku/kapanma, ve **IP whitelist imkânı**. Docker compose aynen taşınır. (Kullanıcı kararı: kâr kanıtlanınca.)
- [ ] **A2. API anahtar hijyeni (gerçek hesap):** Sadece SPOT trade izni, **withdrawal KAPALI**, IP whitelist = VPS IP. Gerçek key düz-metin dosyada ASLA tutulmaz (`binance-testnet-keys.txt` alışkanlığı testnet'te kalır); `.env` chmod 600. Not: Binance Global/TR seçimi kullanıcının hesap/KYC durumuna göre — teknik taraf ikisine de uyar (BASE URL).
- [ ] **A3. İzleme paketi:** S4 heartbeat + mevcut gün sonu raporu + haftalık equity özeti; Telegram mesajlarını GET query-string yerine POST body ile gönder (uzun raporlarda URL limiti).

## FAZ 3 — Kademeli gerçek para
- [ ] **G1. Forward-test:** Seçilen TF ile 2-4 hafta testnet; gün sonu raporlarını backtest beklentisiyle kıyasla (KAPI B).
- [ ] **G2. Küçük başlangıç ($100-300):** DİKKAT: %10 pozisyon × $200 = $20/pozisyon → notional sınırına yakın; küçük sermayede `positionPct`/`maxPositions`'ı yeniden boyutlandır (ör. max 3-4 pozisyon × %25).
- [ ] **G3. 1 ay canlı-küçük:** Gerçekleşen slippage+komisyon vs backtest varsayımı raporu; uyumluysa sermayeyi kademeli artır (ör. ayda en fazla 2×, günlük −%5 devre kesici ve max DD sınırı içinde kaldıkça) (KAPI C).
- [ ] **G4. Kayıt/vergi:** `trade-history.jsonl` kalıcı arşiv; TR vergi durumu için mali müşavir takibi (bot tarafında tam kayıt hazır olur).

---

## Önerilen icra sırası
1. **S1** (5 dk, güvenlik — beklemez)
2. **Faz 0 backtest** (yarım-1 gün; KAPI A kararı)
3. **S2+S3+S4** (state güvenliği + alarm + heartbeat — "kör uçuş" biter)
4. TF kararını uygula (B4) + **S5-S10** sertleştirme
5. Forward-test başlat (G1) → paralelde **A1 VPS** kararı
6. KAPI B geçilirse **A2 + G2** ile küçük gerçek para

*Mevcut güçlü yanlar (değişmez): kapanmış-mum sinyali, trailing stop, ADX kapısı, fee-safe satış, cooldown+onay akışı, nakit tampon, devre kesici, hata alarmı workflow'u, skor-öncelikli alım, Radar'ın stablecoin/kaldıraç-token dışlaması.*
