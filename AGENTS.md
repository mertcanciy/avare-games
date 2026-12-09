<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Proje: Avare

Arkada şarkı çalarken görev/acele olmadan oynanan tarayıcı oyunları (şu an 4 oyun, şarkı: Bengü – Saygımdan; ileride başka oyun/şarkı eklenebilir). Site adı şarkıdan bağımsız: şarkı adı sadece çalan şarkı bilgisi (`lib/music.ts`) ve künyede geçer. localStorage anahtarları (`saygimdan-*`) bilerek eski adla kaldı (değiştirmek girişleri ve tercihleri sıfırlar). Next.js 16 (App Router), React 19, TypeScript, Tailwind v4, three + @react-three/fiber + drei + @react-three/postprocessing, Zustand. Backend: liderlik tablosu için Next route handler'ları + Upstash Redis (Vercel Marketplace, `KV_REST_API_*`); giriş = kullanıcı adı + şifre (scrypt) ya da Firebase Auth (Google / mail linki); cihazda token.

## Komutlar
- `npm run dev` · `npm run build` · `npm run lint` (test altyapısı yok; doğrulama = lint + build + tarayıcıda deneme)
- Deploy: Vercel, otomatik değil → `vercel --prod` (temiz `main` üzerinden)

## Dosya yapısı
```
src/app/
  layout.tsx              kök layout: SongDock (şarkı), Vercel Analytics
  page.tsx                açılış (Oyna → giriş penceresi) + liderlik bölümü
  games/page.tsx          oyun listesi (girişsiz de açılır; oyuna tıklayınca giriş penceresi)
  liderlik/               liderlik sayfası (?oyun=<slug> o sekmeyle açar)
  api/                    users (ad durumu / hesap aç) · login (ad + şifre) · auth/firebase · auth/handoff (mail linki başka yerde açılınca) · me · scores · leaderboard
  play/[slug]/page.tsx    oyun sayfası (generateStaticParams, oyun viewport'u)
  manifest.ts             PWA: ad, /games açılışı, tam ekran, ikonlar (public/icons/); apple-icon.png, favicon.ico = plak
src/lib/
  games.ts                oyun kaydı: GameSlug, başlık, açıklama, kontroller, renk
  store.ts                Zustand: kullanıcı {id, name, via, token} (persist v3), useLoginDialog; useMusicStore'u musicEngine'den verir
  scores.ts               istemci+sunucu ortak: ad/şifre kuralları, ad anahtarı (i/ı/İ/I tek harf), tablo tipleri, oyun başına saniyede max puan
  sessionScore.ts         oyundaki bu ziyaretin puanı (HUD skorunun artışları), çıkışta/duraklatmada gönderilir
  api.ts firebaseClient.ts   API çağrıları (Bearer token) · Firebase Auth (ilk kullanımda dinamik yüklenir)
  server/                 db.ts (Redis anahtarları), players.ts (token, oyuncu, şifre + 15 dk'da 10 yanlışta kilit, Firebase token doğrulama: jose + Google JWKS)
  musicEngine.ts          şarkı çalar (React dışında tekil): görünür YouTube embed'i, useMusicStore
  music.ts                YouTube id, şarkı/sanatçı adı
src/components/
  PlayShell.tsx           oyun kabuğu: Başlat ekranı, geri/tam ekran, dokunmatik/klavye yardım
  SongDock.tsx            görünür YouTube oynatıcısının kutusu + aç düğmesi; oynatıcıyı önceden hazırlar
  site/                   site UI (Chrome, plak, kapak görselleri, InstallHint: iPhone'a "Ana ekrana ekle" ipucu,
                          LoginDialog: tek giriş penceresi (layout'ta), Leaderboard: tablolar + önbellek, Account: nav)
  games/
    index.ts              slug → oyun bileşeni (dynamic, ssr:false)
    Spiderman.tsx Drift.tsx F16.tsx Traffic.tsx   her oyun tek dosya: sahne + fizik + HUD
    shared/               tüm oyunların ortak parçaları
      World.tsx           gökyüzü/ışık/gölge/sis + post-processing, adaptif DPR, shader ısıtma
      City.tsx cityGen.ts facade.ts streetAssets.ts   tohumlu şehir, bina shader'ı, sokak objeleri
      GameHud.tsx         HUD bileşenleri
      TouchControls.tsx   oyun başına dokunmatik düzen (LAYOUTS, TOUCH_HELP)
      touch/              dokunmatik parçalar: kit.tsx (boyutlar, buton yüzleri, parmağı takip eden
                          Cluster), SteeringWheel.tsx, Stick.tsx, ThrottleLever.tsx
      touchPrefs.ts       dokunmatik tercihler (Drift otomatik gaz), cihazda saklanır
      touchRecorder.ts    ?rec=1 gerçek cihaz dokunuş kaydı (tekrar oynatmak için)
      input.ts useKeys.ts usePointerLook.ts useDevice.ts   klavye + sanal tuşlar/analog girdiler, fare, cihaz
      Particles.tsx Rings.tsx Car.tsx
    spiderman/ drift/ f16/ cars/   oyuna özel modüller (cars/ = Drift + Makas ortak araçlar)
public/models/ (spiderman.glb) · public/covers/<slug>.jpg (oyun kapakları)
```

## Bir oyun nasıl kurulu
- `Oyun({ started })` → `<Canvas dpr={useCanvasDpr()} gl={CANVAS_GL}>` + HUD. Sahne `useMemo` ile sarılı; HUD state'i (≈10 Hz) sahneyi yeniden render etmez.
- Sahne: `<WorldAtmosphere preset>` + içerik + en sonda `<WorldEffects preset started={started} />`.
- Oyun durumu `useRef` içinde, `useFrame`'de sabit adımlı fizik (1/120 s) + render interpolasyonu. Frame içinde allocation yok (modül seviyesi scratch vektörler).
- Girdi: `useKeys()` (klavye + dokunmatik sanal tuşlar aynı `KeyboardEvent.code` adlarıyla). Analog dokunmatik girdiler `input.ts`'te: `virtualStick` (sol çubuk), `virtualSteer` (direksiyon, sağ +), `virtualThrottle` (F-16 gaz kolu; `null` = klavye). `active` iken oyun bunları tuşlara tercih eder.

## Dokunmatik kontroller
- Boyutlar ekranın kısa kenarına göre (`vmin`, `touch/kit.tsx` → `SIZE_VARS`); yatay telefonda ana buton ≈82 px, direksiyon ≈160 px.
- Sağ taraftaki butonlar bir `Cluster`: parmak kaldırmadan butondan butona kayılır (Gaz → Nitro), `chord` iki butonun arasına basınca ikisini birden basar (Gaz + El freni), `look` butondan başlayan sürükleme kamerayı çevirir (Ağ).
- Joystick ve direksiyon **ilk temas noktasını** referans alır ve dokunuş boyunca değiştirmez: çıktı = parmağın ilk değdiği yerden uzaklığı (joystick kenarda kırpılır, merkez kaymaz; direksiyon sadece yatay kaymaya bakar, ~75 px = tam kilit). Açıya ya da ekran kenarına göre hesaplama geri getirme; telefonda "saçmalıyor" diye geri döndü.
- F-16 dokunmatikte sol çubukla uçar (`TOUCH_FLY`): yana = yatış açısı, yukarı/aşağı = tırmanış açısı, tutulur; bırakınca düz uçuş. Çubuğun ucu (eksen başına > 0.88, halka kırmızı yanar) sert manevra: yukarı = sürekli çekiş (loop), yana = 84° yatış + çekiş (sert dönüş), aşağı = dik dalış.
- F-16 masaüstü (fare nişanı, `AIM`): kamera nişana bakar, uçak onu kovalar. Kokpitte de aynısı: göz uçağa sabit ama bakış nişanda, ufuk büyük ölçüde düz (`cockpitRoll` 0.3); kokpiti burna kilitlemek (eski hali) fareyle oynanmaz hale getiriyordu. A/D fareyle dümen: nişanı yatayda kaydırır, uçak kanat yatırmadan döner (~28°/s). Ok tuşları / dokunmatikte kokpit uçakla birlikte döner.
- Ağ Sallan'da havadayken sol çubuk döndürür, kamera arkadan takip eder (`TOUCH`): serbest uçuşta hız vektörü döner; ağdayken yanal çekiş kuvveti uygulanır, ip olduğu yerde kalır. Çubuk veya A/D ile dönüşte ve sonraki 0,4 sn içinde yeni ağ basışı hareket yönündeki güvenli iç çapaları önce dener; iç taraf kapalıysa dış tarafı da dener. Yatay hız 1 m/s altına düşerse son güvenilir hareket yönü korunur; geri dönüşte hatırlanan taraf dünyada aynı kalır.
- Ağ Sallan dokunmatikte çubuk sadece koşturur (tam itiş = W = 10 m/s); depar sadece Koş düğmesi. Çubuğun ucuna "depar" bağlama: telefonda tam sapma ~50 px, neredeyse her itiş depar oluyordu, ağ atılınca da (16 m/s + fırlatma) "uçuyor" hissi veriyordu. Ağdayken çubuğun ileri çekişi klavyedeki W ile aynı (analog `inY` → `PUMP`). Ölçüm: masaüstü W+Space ile telefon tam çubuk+Ağ aynı hız/yükseklik eğrisini vermeli.
- Makas: korna sağ grupta (frenin üstünde), gazla arasına basınca ikisi birden; direksiyon göbeği sadece süs (korna orada olunca direksiyonu çeviren başparmak korna çalamıyordu).
- Drift dokunmatikte varsayılan **otomatik gaz** (`touchPrefs.ts`, üstteki "Oto gaz" düğmesi, cihazda hatırlanır): sağda el freni + fren. Kapatınca pedallar gelir.
- Duraklatma (dokunmatik): oynarken aynı URL'ye bir geçmiş kaydı eklenir; iOS kenar kaydırması / Android geri hareketi oyundan çıkarmaz, duraklatma ekranını açar (ikinci geri gerçekten çıkar). Android'de tam ekrandayken ilk Geri tam ekrandan çıkar; oyun sırasında Tam ekran düğmesi dışındaki bir yolla tam ekrandan çıkmak oyunu da duraklatır. Uygulama arka plana gidince de duraklar. Oyunlara dön oku, `saygimdanPause` kaydını `/games` ile değiştirir; sonraki Geri `/play/...` sayfasına gider, aynı URL koruma kaydında kalmaz. `PlayShell.tsx` → `phase`.
- Sahne bekletme: başlangıç ekranında portre yönlendirme perdesinin arkasında da çizilir ve ısınır; oyun sırasında portrede "Dikey devam et" seçilmemişse veya oyun duraklatılmışsa R3F kareleri durur.
- His testleri (`/tmp/sgmobile/t-feel.mjs` tipi): "girdi geliyor mu" yetmez; parmak X px oynayınca çıktı ne kadar, hızlı savuruşta tam kilide varıyor mu, ilk temas sıfır mı, dönüş hızı °/s kaç, bunları ölç.

## Ağ Sallan salınım fiziği
- Hızın kaynağı **sarkaç** (yerçekimi + düşüş yüksekliği). Ağdayken sabit ileri itiş yok; W / çubuk ileri = "pompa" (`PUMP`, ipin çapa altında dikleştiği dipte en güçlü, `SWING_CRUISE` ≈ 130 km/h'ye yaklaşınca söner). Sürükleme 26 m/s üstünde artar, seyir hızının üstünde daha da güçlenir. Sert tavan `MAX_SPEED` 52 m/s. Hedef eğri: 1. salınım ~70, 4–5 salınımda 100–110, usta oyuncu 130–160 km/h.
- Ağ çabuk ulaşır (`SWING_WEB_SPEED` 1200 m/s; zip ve sapan ayrı). İp gerilince konum bir anda sıçramaz; yakalama 0,22 sn boyunca sertleşir (`CATCH_TIME`), ipin dışına giden hız kesilmek yerine yayın teğetine döner. Sokak seviyesine inmemek için ip en çok 9–17 m/s sarılır. Kamera yayın dibini yumuşak takip eder, ipin yana çekişine göre en çok ~4° yatar; ağ varınca çizgi düzleşir.
- Ağı basılı tutunca çapa değişmez: hız yeterse ip dikeyden öne doğru ~90°'ye kadar çıkar; ip gevşeyebilir, kahraman doğal olarak geri salınır. Yeni ağ için bırakıp yeniden bas. Bırakınca hız korunur; yükselirken ip öne yatmışsa açıya göre ileri/yukarı ek hız gelir. İsabetli bırakış "Tam zamanında!" afişi ve öne takla verir. Yere temas salınımı bitirirse yeniden basmak gerekir (`webLock`).
- Çapa seçimi (`findAnchor`): öne ve yukarı. Oyuncu yön değiştirmiyorsa atış yakındaki sokak eksenini izler. Yerden kalkışta yakın cephe, havada uygun yükseklikte (`SKY_ANCHOR_MAX_Y`, 90 m) sokağın devamındaki gök çapası tercih edilir. Bina ve gök çapaları canlı 120 Hz ip adımıyla (`stepRope`) önden kontrol edilir. İpin yana çekişi sönümlenir (6/s); yönlendirme ve kamera bir sonraki atışı etkiler. Cepheye sürtmek tırmanmayı başlatmaz: duvara doğru girdi gerekir.
- Ölçüm aracı: headless Playwright + `window.__spider.st`, `st.dbgTime = 8` ile hızlandırılmış (fizik yine 120 Hz); hız/yükseklik tablosu ~1 dk'da 25 s oyun verir. Değiştirince önce/sonra eğrisini karşılaştır.
- **Ağ kanatları** (`WING`, `stepGlide`, F / "Kanat"): serbest uçuşta, yatay hız ≥ 12 m/s iken basılı tutulur; ağ atmak, zip, duvar, yer ve Shift (dalış) kapatır. Düz uçuşta kaldırma yerçekimini karşılar, dikey hız `WING.sink` 3.5 m/s'ye oturur (yavaşken daha hızlı batar), hız **artmaz** (ölçüm: 60 m / 25 m/s'den 366 m, süzülme oranı ≈ 6.2). S / çubuk geri: dik iniş + hızlanma (`maxSpeed` 44); W / çubuk ileri: tırmanış, hızı yakar, yatay hız 10'un altına inince stall → kanat kapanır ve yeniden basmak gerekir (`wingLock`). A/D döndürür (`turnRate`), dokunmatikte çubuk zaten döndürür; gövde yatar (`wingBank`). Görsel: `webWings.ts` tarafta 3 üçgen, kemiklere bağlı; `heroAnim` glide katmanı.

## Şarkı
- Şarkı sadece YouTube'daki resmi videodan, **görünür** standart YouTube embed'iyle çalar (DMCA şikayeti sonrası, 2026-09). Site ses dosyası barındırmaz; mp3 desteği kaldırıldı, geri getirme. YouTube API kuralları (Developer Policies III.I): gizli/arka plan oynatıcı yok, sesi videodan ayırma yok, oynatıcının üstüne bir şey koyma yok, YouTube kontrolleri açık (`controls: 0` yok), en az 200×200 px.
- Kural: oynatıcı ekranda (`open`) değilken şarkı çalmaz. Çalma oynatıcıyı açar, kapatmak durdurur, sekme gizlenince durur, giriş penceresi (oynatıcının üstünü kapatır) açıkken bekler (`music.hold("login")`). Giriş penceresini açan düğmeler şarkıyı başlatmaz.
- Oynatıcı kutusu `SongDock`'ta, kök layout'ta; iframe onun içinde kurulur (`music.attach`) ve hiç taşınmaz (taşımak yeniden yükler). Kapalıyken DOM'da kalır, görünmez ve duraklatılmış.
- Tarayıcılar sesi sadece dokunuşun içinde başlatır: çalmayı tıklama işleyicisinden **senkron** çağır (`music.play()` / `music.playWithGame()`, ya da `useMusicStore().start`). Araya `await`, efekt ya da `setTimeout` girmesin. Tarayıcı reddederse `blocked`: kullanıcı görünür oynatıcıdaki ▶'e basar (görünmez oynatıcıyı düğmenin altına koyma hilesi kaldırıldı, kural dışı).
- **Sadece masaüstü:** dokunmatik cihazlarda (`isTouchDevice`) şarkı yok: `SongDock` hiç çizilmez, `music.prepare/play` hiçbir şey yapmaz (YouTube yüklenmez), "Şarkıyla oyna" anahtarı gizli. ≥ 200×200 YouTube kutusu telefonda oyunun yarısını kaplıyordu. Telefona uyarlanmış, taşınabilir sürüm `feat/movable-song-player` branch'inde duruyor (kaçınılacak bölgeler, parça bazlı yerleşim, 440 kontrollük test).
- Oyunda oynatıcı açıkken sağ üst köşede (356×200) HUD'un yerini alır: HUD sadece skoru gösterir (`HudStack`, ilk kutu = skor) ve skor oynatıcının soluna geçer. Üst banttaki ortalanmış HUD yazıları (ipuçları, banner, Drift kapı oku) `hud-avoid-song` sınıfıyla iki yandan oynatıcı genişliği kadar içeri alınır: ortada kalır, oynatıcının altına girmez (`html[data-song-open]`, globals.css). Ekranın ortasındaki kartlar (çarpma/sonuç `HudModal`, `HudEdge`) oynatıcının altında kaldığı için kaymaz; sola kaydırma "ortada değil" diye geri döndü. Yeni ortalanmış HUD öğesi eklersen bu sınıfı ver.
- Masaüstünde Başlat / Devam et şarkıyı aynı tıklamada açar (`music.playWithGame()`), Başlat'ın yanındaki "Şarkıyla oyna" (`songOn`, cihazda saklanır) açıksa. Oynatıcıyı açmak bunu açar, kapatmak kapatır.
- Makas'taki araç ekranında video oynatma: yapılmadı. YouTube ≥ 200×200 ister, perspektifle çarpıtılmış oynatıcı "değiştirilmiş" sayılır ve dış kameralarda görünmez olur (gizli oynatıcı).
- Web Audio (korna) için `keepAudioContextUnlocked(ctx)`: iOS'ta sonraki dokunuşta context'i açar.

## Liderlik tablosu
- Oyun, HUD skoru değişince `trackScore(skor)` çağırır (her oyunda tek satır). Skor düşerse yeni tur sayılır; kazanılan = artışların toplamı. `PlayShell` gönderilmemiş puanı duraklatınca, sekme gizlenince, `pagehide`'da (sendBeacon) ve oyundan çıkınca yollar; sunucu `lb:<slug>` ve `lb:all`'a ekler.
- Sunucu puanı `MAX_POINTS_PER_SEC × oynanan saniye + tampon` ile kırpar (`lib/scores.ts`). Oyunda puan formülü büyürse bu sınırı da güncelle.
- Localhost ve canlı aynı Redis'i kullanır: test oyuncularını silmeyi unutma.
- Firebase ayarı: `NEXT_PUBLIC_FIREBASE_{API_KEY,AUTH_DOMAIN,PROJECT_ID,APP_ID}`. Yoksa Google/Mail düğmeleri gizlenir, sadece kullanıcı adı kalır. Yeni alan adı → Firebase "Authorized domains"a ekle.

## Yeni oyun eklerken dokunulacak yerler
`lib/games.ts` (GameSlug + kayıt) · `lib/scores.ts` (MAX_POINTS_PER_SEC) · oyunda `trackScore` · `components/games/index.ts` · `app/play/[slug]/page.tsx` (generateStaticParams) · `shared/TouchControls.tsx` (LAYOUTS, TOUCH_HELP) · `public/covers/<slug>.jpg`

## Performans kuralları (ölçülerek bulundu)
- DPR'ı sadece `useCanvasDpr`/`WorldEffects` yönetir; Canvas'a sabit `dpr` verme (her render'da adaptif ayarı ezer). `frameloop` bekletmesi de dört Canvas'a prop olarak verilir; R3F her render'da Canvas ayarlarını yeniden uygular.
- Mobilde çözünürlük piksel bütçesiyle (`TOUCH_BUDGETS`, `screen.width × screen.height`, 1.1 MP'den başlar ≈ telefonda DPR 1.8; tablet ×1.7); yön değişince ekran piksel alanı sabit kalır. Kalite seviyesi oyun başına saklanır. Sabit DPR 1 telefonda "düşük çözünürlüklü video" gibi görünüyordu. Yavaş cihaz ölçülen fps'e göre tek adımda doğru seviyeye iner (çoğu zaman Başlat ekranı açıkken), adım işe yaramazsa (30 Hz pil tasarrufu, CPU sınırı) durur, asla yukarı çıkmaz. Ekran tazeleme hızı sahne yüklenmeden 45 kare ölçülür (`measureDisplayHz`, en çok 1500 ms); oyun sahnesi ölçüm bitmeden mount edilmez.
- Bekletme, CSS boyutu veya DPR değişince fps ölçümü sıfırlanır ve bir saniye bekler; DPR değişince post-processing composer hedefleri de yeniden boyutlanır.
- Mobilde bloom zinciri kısa (`levels 6`), SMAA `LOW`: daha az tam ekran geçiş = daha çok piksel.
- Oyun ekranında (canvas üstünde) `backdrop-blur` kullanma.
- N8AO'nun transparency-aware modunu açma (sahneyi 2 kez fazladan çizer).
- Gizli başlayan efektler shader ısıtmasına otomatik girer (`World.tsx` → `useWarmUp`); ayrıca bir şey gerekmez.
- Sık değişen instanced buffer'larda sadece değişen aralığı yükle (`addUpdateRange`).

## PWA
- Yüklenebilir uygulama: `app/manifest.ts` + ikonlar yeterli (service worker yok, offline yok; şarkı zaten internet istiyor). Kurulumu test etmek HTTPS ister (yerel `http://192.168…` adresinde telefon "Ana ekrana ekle"yi tam desteklemez) → Vercel önizleme.
- iPhone'da ana ekrandan açılan uygulama Safari'nin localStorage'ını görmez: kullanıcı ilk açışta adını tekrar girer.
- Yüklü uygulama tam ekran çalışırken (`display-mode: fullscreen`) oyundaki tam ekran düğmesi gizlenir.

## Mobil / test
- `?touch=1` / `?touch=0`: dokunmatik arayüzü zorla. Drift/Makas'ta `?cam=` debug kameraları.
- Tam ekran + yatay kilit `PlayShell.tsx`'te (iOS kilidi desteklemez → "yan çevir" ekranı).
- Headless test (sadece dev): `window.__touch` (sanal tuşlar + analog girdiler), `__traffic`, `__drift`, `__f16`, `__spider` (oyun durumu), `__music()` (şarkı durumu). Çoklu dokunuş için CDP `Input.dispatchTouchEvent` (parmağı kaldırmak: o noktayla `touchEnd`). `?gpuload=12`: her kareye milyon piksel başına 12 ms yük ekler (yavaş telefon GPU'su taklidi, adaptif kaliteyi denemek için).
- Mobil autoplay'i denemek için Chrome'u `--autoplay-policy=user-gesture-required` ile aç.
- Gerçek cihaz kaydı: oyun sayfasına `?rec=1` ekle → oyna → üstteki "● Kayıt" (ya da geri kaydır) → "Dokunuş kaydını paylaş" (paylaşım menüsü / indirme). Dosya gerçek parmak hareketlerini (koalesce örnekler dahil, son ~90 s) içerir; headless Chrome'da aynı viewport ile tekrar oynatılabilir (CDP touch). Hiçbir yere gönderilmez. `shared/touchRecorder.ts`.
- His testlerinde parmakları insanlaştır: hedeften birkaç px sapan temas, eğri ve yumuşak yol, ~120 Hz örnek, örnek başına ~1 px titreme. Sadece kusursuz sentetik dokunuşla geçen test yetmez.
