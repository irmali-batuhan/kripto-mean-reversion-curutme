🇹🇷 **Türkçe** &nbsp;|&nbsp; 🇬🇧 [English](README.en.md)

# n8n Kripto Al-Sat Botu — bir çürütme çalışması

> **Bu bot para kazandırmıyor. Bu repo, onu nasıl ölçtüğümün kaydıdır.**
>
> Gerçek parayla kullanmayın. Nedenleri aşağıda, tek tek.

> [!NOTE]
> **Bu proje sonlandırıldı.** Bot 2026-07-08'de durduruldu, geliştirme devam etmiyor. Kod ve ölçümler olduğu gibi bırakıldı; bakım yapılmayacak, issue/PR'lara yanıt verilmeyebilir. Aşağıdaki sonuç sebebiyle bu stratejiyi — ve genel olarak aktif trading'i — sürdürmüyorum. Repo, meraklısına bir başlangıç noktası ve bir uyarı olarak duruyor.

n8n üzerinde çalışan, Binance Spot Testnet'e bağlı, mean-reversion (dip-alım) stratejili bir kripto al-sat botu. Yanında da botun stratejisini beş yıllık veriyle test edip **çürüten** bir backtest motoru.

Sonucu baştan söylüyorum ki kimse umutlanıp aşağı kaydırmasın:

```
5 yıllık walk-forward (2021-07 → 2026-07, ardışık ve örtüşmeyen 365 günlük pencereler)

                    Bileşik getiri      CAGR
  MR_TP15 (bu bot)        +14,9%        2,81%
  BTC al-tut              +82,2%       12,75%
  USD risksiz faiz           ~%4-5/yıl (yaklaşık)
```

Bot, **hiçbir şey yapmayan** BTC al-tut stratejisinin altında kaldı. Daha kötüsü: parayı hiç kıpırdatmadan faizde tutmanın da altında kaldı. Yani bu sistemin ürettiği tek şey, risksiz faizden daha düşük bir getiri karşılığında 7/24 çalışan bir altyapı ihtiyacı oldu.

---

## Peki neden yayınlıyorum?

Çünkü kod çalışıyor, ölçüm dürüst ve **kimse "denedim, olmadı" yayınlamıyor.**

İnternet, çalıştığı iddia edilen trading botlarıyla dolu. Çoğu tek bir zaman penceresine aşırı-uydurulmuş, komisyon düşülmemiş, survivorship bias'lı, ve asla ayrık dönemlerde test edilmemiştir. Bu repoda bunların hepsinin nasıl yapılacağı — ve yapıldığında sonucun nasıl buharlaştığı — var.

Bu repoda değerli olan şey strateji değil. Bunlar:

1. **Dürüst bir backtest motoru** (`bot/backtest.mjs`). Gap-down'da stop fiyatından değil açılıştan çıkar; aynı mumda stop ile kâr-al çakışırsa kötümser olanı (stop) seçer; `pitUniverse()` ile look-ahead bias'ı keser; `END` parametresiyle ayrık dönem (walk-forward) testi yapar; komisyonu varsayılan olarak gerçek taker oranından (%0,1) düşer.
2. **Negatif bir sonuç**, tek komutla tekrar üretilebilir halde.
3. **Strateji-nötr risk altyapısı**: günlük zarar devre kesicisi, ATR tabanlı stop, stop sonrası cooldown + manuel onay, dosya kilidi (heartbeat'li), yetersiz geçmişi olan coin'ler için "orphan" koruması, idempotent gün sonu raporlaması.
4. **n8n operasyonel dersleri** — hiçbir dokümanda yazmayan, canlıda öğrenilmiş şeyler. (Aşağıda ayrı bölüm.)

Meraklı biri buradan devam etmek isterse: elinde en azından **yanlış cevabın haritası** olsun istedim.

---

## Ne test edildi

**Strateji: MR_TP15** — 1 günlük mumda mean-reversion (dip-alım).

| | Kural |
|---|---|
| **Giriş** | Kapanmış 1g mumda `RSI14 ≤ 25` **ve** Bollinger `%B ≤ 0` (fiyat alt bandın altında kapanmış) |
| **Kâr-al** | `giriş + 1,5 × ATR` (canlı fiyat, mum içi) |
| **Hedef çıkış** | `%B ≥ 0,55` **veya** `RSI ≥ 55` |
| **Sert stop** | `giriş − 2,0 × ATR` → 1 saat cooldown + manuel `/al` onayı |
| **Zaman stopu** | 10 gün |
| **Pozisyon** | Serbest sermayenin %10'u, en fazla 10 açık pozisyon |
| **Koruma** | %15 nakit tamponu, günlük −%5 gerçekleşen zararda yeni alım durur |
| **Evren** | 30 coin (15 majör + 15 üst-cap), her biri ≥210 günlük muma sahip |

> **Not:** Backtest'teki `MR_TP15` varyantı `stopAtrMult: 2,5` kullanır; canlı bottaki değer `2,0`'dir (sonradan ayarlandı). Aşağıdaki rakamlar `2,5` içindir. Bu tür küçük tutarsızlıklar, parametre aramasının ne kadar kaygan bir zemin olduğunun da göstergesi.

---

## Sonuçlar

### 1. Walk-forward: beş ayrık yıl

Komisyon %0,1/işlem (Binance VIP0 taker) + %0,03/yön slippage.

| Pencere | Piyasa | BTC al-tut | **MR_TP15** | İşlem | MaxDD | PF |
|---|---|---|---|---|---|---|
| 2021-07 → 2022-07 | ayı | −35,55% | **+6,69%** | 25 | 8,3% | 2,25 |
| 2022-07 → 2023-07 | toparlanma | +44,57% | **−2,43%** | 20 | 7,8% | 0,74 |
| 2023-07 → 2024-07 | boğa | +86,49% | **+1,14%** | 17 | 2,8% | 4,21 |
| 2024-07 → 2025-07 | boğa | +87,64% | **+8,77%** | 13 | 2,7% | 6,48 |
| 2025-07 → 2026-07 | ayı | −44,11% | **+0,32%** | 40 | 9,7% | 1,03 |

**Okunması gereken üç şey:**

- **İyi haber:** Strateji aşırı-uydurulmuş *değil*. Tek pencereye fit edilmiş olsaydı diğer dördünde çökerdi; çökmedi. Karşılaştırma için: momentum tabanlı `BASE` varyantı **her pencerede** −%36 ile −%67 arasında yandı. MaxDD hiçbir dönemde %10'u geçmedi. Risk kontrolleri gerçekten çalışıyor.
- **Kötü haber:** Getiri yok. Beş yıl bileşik +%14,9. BTC al-tut +%82,2 yaptı, üstelik hiçbir şey yapmadan.
- **En önemlisi:** Bu getiri **istatistiksel olarak sıfırdan ayırt edilemiyor.** Yıllık getiriler: ort. +2,90%, std 4,17, n=5 → **t ≈ 1,55**. Beş yıllık veri ve toplam **115 işlem**, stratejinin gerçekten pozitif olduğunu söylemeye yetmiyor. 13 işlemlik bir pencerede PF'nin 6,48 çıkması, edge değil gürültüdür.

Yani "yatayda parayı korur" cümlesi bile fazla iddialı. Doğrusu: **gözlemlenen beş pencerede sermayeyi korudu, ama örneklem bunu kanıtlamaya yetmiyor.**

### 2. Slippage duyarlılığı

Strateji yılda sadece 13-40 işlem yaptığı için işlem maliyetine kırılgan değil. (365 gün, 2025-07 → 2026-07.)

| Slippage /yön | BASE (momentum) | COMBO | **MR_TP15** | PF |
|---|---|---|---|---|
| %0 | −54,94% | −1,32% | **+0,50%** | 1,04 |
| %0,03 | −55,53% | −1,47% | **+0,32%** | 1,03 |
| %0,10 | −56,89% | −1,81% | **−0,08%** | 0,99 |

Getiri zaten sıfıra o kadar yakın ki, %0,10 slippage işareti çeviriyor. Ama düşüş küçük (0,58 puan) — yani stratejinin sorunu maliyet değil, **edge'in kendisinin olmaması.**

### Tekrar üretmek için

```bash
# Walk-forward: beş ayrık pencere
for E in 0 365 730 1095 1460; do
  DAYS=365 TOPN=30 END=$E VARIANTS=BASE,COMBO,MR_TP15 SLIP=0.03 node bot/backtest.mjs 1d
done

# Slippage duyarlılığı
for S in 0 0.03 0.10; do
  DAYS=365 TOPN=30 VARIANTS=BASE,COMBO,MR_TP15 SLIP=$S node bot/backtest.mjs 1d
done
```

Ham çıktılar `results/` altında. İnternet bağlantısı ve Node 18+ dışında bir şey gerekmez; API anahtarı istemez (Binance public endpoint).

---

## Bu backtest'e de tam güvenmeyin

Kendi ölçümümün zayıflıklarını saklamanın anlamı yok:

- **Survivorship bias — düzeltilemedi.** Coin evreni *bugünün* Binance listesinden çekiliyor (`backtest.mjs:141`). 2021'de top-30'da olup sonra çökmüş veya delist olmuş coin'ler veri setinde **yok**. `pitUniverse()` sıralamayı geçmişe göre yapar ama *üyeliği* düzeltemez — Binance API o coin'leri artık döndürmüyor. Bu bias mean-reversion'ı özellikle şişirir: "düşen geri döner" tezi, sadece geri dönenlerin hayatta kaldığı bir örneklemde test ediliyor. **Yani yukarıdaki +%2,81 iyimser taraftır.** Kodun kendi başlığında (`backtest.mjs:18`) bu uyarı zaten yazılıdır.
- **Tek varlık sınıfı, yüksek korelasyon.** 30 coin "30 bağımsız test" değil; kripto majörlerinin günlük korelasyonu ~0,8. Efektif bağımsız gözlem sayısı bir elin parmaklarını geçmez.
- **Parametre araması aynı veride yapıldı.** `MR_TP15`, onlarca varyant arasından seçildi. Beş pencerede ayakta kalması bunu hafifletir, ortadan kaldırmaz.
- **Testnet dolumları gerçekçi değil.** Seyrek emir defteri, gerçek slippage yok, kısmi dolum yok. Mean-reversion tam olarak panik dibinde alım yapar — yani likiditenin en kötü olduğu anda.

---

## Neden gerçek parayla test edilemez

Bu bölüm, "ama küçük bir miktarla denesem?" diyen okuyucu için:

1. **Beklenen getiri, risksiz faizin altında.** Riski üstlenmenin karşılığı negatif. $10.000 sermayede yıllık ~$281; 7/24 çalışması için gereken VPS ~$60/yıl. Survivorship düzeltmesi sonrası geriye ne kalacağı belirsiz.
2. **Uptime.** Bot yalnızca bilgisayar + Docker açıkken çalışır; n8n kaçırdığı cron slotunu geri almaz. Bu projede ölçülen gerçek kapsama: **%26** (24 saatte 6,3 saat). Etkisi asimetriktir — 1 günlük mumda *giriş* sinyali gün boyu sabit kalır, kısa çalışma pencereleri onu yakalar. Ama açık pozisyonda *stop-loss* saatlerce uygulanamaz. Kâğıt üstündeki MaxDD %9,7, kapalı bir bilgisayarda geçersizdir.
3. **Bilinen açıklar hâlâ kapalı değil** (aşağıda).
4. **İnsan faktörü.** Fiyata her gün bakan ve her düşüşte üzülen biri, kağıt üstündeki getiriyi hiçbir zaman elde edemez — çünkü en kötü anda satar. Bu, backtest'in modelleyemediği en büyük slippage kalemidir.

---

## Bilinen açıklar (dürüst liste)

Tam liste ve gerekçeler: [`bot/YOL-HARITASI.md`](bot/YOL-HARITASI.md).

| # | Durum | Sorun |
|---|---|---|
| S1 | ✅ **çözüldü** | Telegram komutları kimlik doğrulamasızdı; artık yalnızca `TELEGRAM_CHAT_ID` komut çalıştırabiliyor (`control-node.js:75-81`) |
| — | ✅ **çözüldü** | Timeout'suz HTTP istekleri → n8n task runner'ını öldürüyordu (aşağıya bkz.) |
| **S2** | ❌ **açık** | State yazımı atomik değil (`trader-node.js:218` doğrudan `writeFileSync`). Yazım ortasında süreç ölürse dosya bozulur ve bot **tüm açık pozisyonları unutur** — stop-loss'suz kalırlar. Çözüm: tmp + `renameSync`. |
| **S5** | ❌ **açık** | Mutabakat (reconciliation) yok. Emir gerçekleşip state yazılamadan süreç ölürse borsa ile state ayrışır ("hayalet pozisyon"). Emirlerde `newClientOrderId` (idempotency) de yok. |
| **S6** | ❌ **açık** | Satışta kısmi dolum guard'ı yok (`trader-node.js:94-100`): `executedQty` kontrol edilmeden pozisyon siliniyor. Satış tam dolmadıysa coin elde kalır, bot unutur. |
| S3 | ❌ açık | Sessiz ağ hatası: `klines_failed` / `account_failed` kullanıcıya bildirilmiyor → stop-loss fiilen devre dışıyken kimsenin haberi olmuyor |
| S4 | ❌ açık | Dead-man switch yok: n8n/Docker/bilgisayar ölürse hiçbir şey haber vermez |
| S8-S12 | ❌ açık | Komisyon-farkında muhasebe, sembol bazlı NOTIONAL, orderbook/spread kontrolü, atomik kilit, saat senkronu |

Bu liste tek başına, "botum çalışıyor" diyen bir repoya neden şüpheyle yaklaşmak gerektiğinin cevabıdır. Çalışan kod ile güvenilir kod arasındaki mesafe, işte bu tablodur.

---

## n8n'de öğrenilenler

Canlıda öğrenildi, hiçbir dokümanda yazmıyor:

- **Timeout'suz `httpRequest`, tüm task runner'ı öldürür.** Bir HTTP isteği TCP seviyesinde asılırsa (ağ kesintisi) sonsuza kadar bekler; n8n JS task runner'ı 300 saniyede "donmuş" sayıp öldürür — ve **o an aynı runner'da koşan diğer execution'lar da beraberinde düşer.** Tek bir hang, üç workflow hatası olarak görünür. Çözüm: her isteğe `timeout` + tur bütçesi (`trader-node.js`, v4.1). Doğrulama: kara delik bir IP'ye timeout'lu istek 3.014 ms'de hata döndü; timeout'suz olan 8 saniye sonra hâlâ asılıydı.
- **`patchNodeField` ile kod yamalamayın.** find/replace, JS `String.replace` kullanır → replacement metnindeki `` $' ``, `$&`, `` $` ``, `$1` **özel kaçış dizileridir**. `'giriş $' + fmt(x)` gibi kod bunlarla doludur; yama uygulandığında satır ortadan kesilir. Doğrusu: kodu tam metin bas (`updateNode` + `parameters.jsCode`), sonra geri okuyup dosyayla karşılaştır.
- **"Docker up" ≠ "bot çalışıyor".** macOS uykuya geçtiğinde n8n durur, kaçan cron slotları geri alınmaz. Saatlik "dark wake" sırasında 20-30 saniye ateşlenir — bu, log'da bot çalışıyormuş yanılsaması yaratır. Gerçek kapsamayı ölçün.
- **State'i elle düzenlerken workflow'u deaktive etmek yetmez.** Uçuştaki execution ölmez; işi bitince bellekteki eski state'i geri yazar ve düzenlemenizi ezer. Deaktive → 45-60 sn bekle → atomik yaz (tmp + rename) → doğrula → reaktive.
- **Code node içinde `new Function`/`eval` etkisizdir** → kod inline gömülmeli, dosyadan yüklenemez. `$helpers` global değildir (`this.helpers`), `$env` globaldir.

---

## Mimari

```
┌──────────────┐   her 10 sn   ┌────────────────────┐
│ Schedule     │──────────────▶│ Al-Sat Motoru      │──▶ Binance Testnet
└──────────────┘               │ (Code node, inline)│──▶ Telegram
                               └─────────┬──────────┘
                                         │ okur/yazar
                               ┌─────────▼──────────┐
                               │ bot-state.json     │  pozisyonlar, watchlist,
                               │ bot-lock.json      │  cooldown, işlem defteri
                               └─────────▲──────────┘
                                         │
┌──────────────┐   her 15 sn   ┌─────────┴──────────┐
│ Telegram     │──────────────▶│ Kontrol (polling)  │  /liste /ekle /çıkar /al
└──────────────┘               └────────────────────┘
                               ┌────────────────────┐
                               │ Gün Sonu Raporu    │  günde 1 kez, idempotent
                               └────────────────────┘
```

| Dosya | Ne |
|---|---|
| `bot/backtest.mjs` | **Asıl değerli parça.** Backtest + strateji arama motoru. Canlı sisteme dokunmaz. |
| `bot/trader-node.js` | Al-Sat motoru (n8n Code node kaynağı) |
| `bot/control-node.js` | Telegram komut/buton işleyici (polling) |
| `bot/daily-report-node.js` | Gün sonu raporu + bot sağlık teşhisi |
| `bot/radar-node.js` | Dinamik coin tarayıcı (mean-reversion'a geçince pasifleştirildi) |
| `bot/score-engine.mjs` | 7 indikatörlü bileşik skor (momentum dönemi) |
| `bot/DURUM.md` | Sistemin son teknik durumu |
| `bot/YOL-HARITASI.md` | Gerçek paraya geçiş planı — **terk edildi**, tarihsel kayıt olarak duruyor |
| `results/` | Yukarıdaki testlerin ham çıktıları |

## Kurulum

```bash
cp .env.example .env      # anahtarları doldurun (testnet!)
docker compose up -d      # n8n → http://localhost:5678
```

n8n Code node'larının içeriği `bot/*.js` dosyalarından kopyalanır (n8n dosyadan kod yükleyemez).

Backtest'i çalıştırmak için Docker gerekmez:

```bash
node bot/backtest.mjs 1d           # Node 18+, API anahtarı gerekmez
```

---

## Sonuç: bu projeden çıkan asıl ders

> Getiri, harcanan emekle orantılı değildir. Bazı alanlarda daha çok uğraşmak daha kötü sonuç verir.

Beş pencerelik walk-forward'ı koşmak on dakika sürdü. Onları koşmadan önce bu bot canlıya alınmıştı, forward-test başlamıştı, "gerçek para yol haritası" yazılmıştı. Ölçüm, planların hepsini geçersiz kıldı.

Ve bir metodoloji dersi: bu projenin ilk "KAPI A" tanımı **"komisyon sonrası pozitif getiri"** idi. Bu eşik yetersizdi — strateji onu teknik olarak *geçti* (5 pencerenin 4'ünde pozitif). Doğru eşik şu olmalıydı: **risksiz faizi yenmek, ve istatistiksel olarak anlamlı olmak.** İkisinde de kaldı.

Bir stratejiyi çürütmek, onu doğrulamaktan çok daha ucuzdur. Önce çürütmeyi deneyin.

---

## Lisans ve sorumluluk reddi

MIT — bkz. [LICENSE](LICENSE).

Bu yazılım **eğitim ve araştırma amaçlıdır**. Yatırım tavsiyesi değildir. Yazarı, bu kodun kullanımından doğacak hiçbir finansal kayıptan sorumlu değildir. Kod, gerçek para ile kullanılmak üzere tasarlanmamıştır ve yukarıda sıralanan açıklar nedeniyle bu haliyle **güvenli değildir**.

Gerçek parayla denemeyin. Denerseniz, kaybetmeyi göze alabileceğinizden fazlasını koymayın — ki bu strateji için doğru miktar sıfırdır.
