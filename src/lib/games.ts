export type GameSlug = "spiderman" | "drift" | "f16" | "traffic";

export interface GameInfo {
  slug: GameSlug;
  title: string;
  subtitle: string;
  description: string;
  goal: string;
  controls: { keys: string[]; label: string }[];
  accent: string;
  /** soft tint used on the light UI (card glow, badges) */
  tint: string;
}

export const GAMES: GameInfo[] = [
  {
    slug: "spiderman",
    title: "Ağ Sallan",
    subtitle: "Gökdelenlerin arasında ağ atarak sallan",
    description:
      "Gökdelenlerin arasında ağ at, sark, bırak ve tekrar yakala. Binalara tırman, duvarlarda koş. Şehre dağılmış ışık halkalarını topla, hızını koru.",
    goal: "Sokakların üstündeki halkalardan geç. Yere değmeden ne kadar uzun sallanırsan kombo o kadar büyür; duvarlara tırmanıp çatılardan atla.",
    controls: [
      { keys: ["Sol Tık", "Space"], label: "basılı: ağ at ve sallan, bırak: uç · yerde kısa bas: zıpla" },
      { keys: ["Shift", "Space"], label: "yerde dururken basılı tut: çömelip güç topla, bırak: yükseğe sıçra" },
      { keys: ["Q", "Sağ Tık"], label: "zip: baktığın yere ağ fırlat, hızla çekil (basılı tutarsan fırlarsın)" },
      { keys: ["C"], label: "sapan: yerde / çatıda basılı tut, bırak fırla (0,25–1,5 sn); yön tuşu / Shift / ağ ile iptal" },
      { keys: ["W", "A", "S", "D"], label: "koş / havada yönlen / duvarda tırman" },
      { keys: ["F"], label: "basılı: ağ kanatları — havada hızlıyken süzül (W yüksel, S hızlan, A/D dön)" },
      { keys: ["Shift"], label: "depar · duvarda koşarak tırman · havada dalış (kanatları kapatır)" },
      { keys: ["Space"], label: "duvardayken: duvardan sıçra" },
      { keys: ["T"], label: "havada numara: W öne takla · S geri takla · A/D burgu · yönsüz takla; üst üste atınca stil çarpanı büyür" },
      { keys: ["T"], label: "stil puanı ağ, zip, duvar ya da temiz inişle skora eklenir; numara bitmeden yere düşersen yanar" },
      { keys: ["R"], label: "başa dön" },
    ],
    accent: "#e11d48",
    tint: "#ffe4e6",
  },
  {
    slug: "drift",
    title: "Drift",
    subtitle: "Islak gece asfaltında sokak drifti ve N2O",
    description:
      "Yağmur sonrası neon ışıklı gece sokaklarında sokak drifti. Hızlan, virajdan önce el frenine dokun, duvar sıyrığı ve ters geçişlerle drift zincirini büyüt; driftle dolan N2O'yu viraj çıkışında patlat.",
    goal: "Sarı ışıklı kapılardan sırayla geç, neon clipping bölgelerinde yan yan kay, duvar sıyrığı ve ters geçişlerle ×5 çarpana ulaş. En iyi tur süreni kır.",
    controls: [
      { keys: ["W", "S"], label: "gaz / fren-geri" },
      { keys: ["A", "D"], label: "direksiyon, driftte açıyı ayarlar" },
      { keys: ["Space"], label: "el freni: hızlıyken dokun, drifte gir" },
      { keys: ["Shift"], label: "N2O nitro: driftle dolar, viraj çıkışında fırlatır" },
      { keys: ["C"], label: "kamera (Takip / Alçak / Kaput)" },
      { keys: ["V"], label: "araç rengi & neon değiştir" },
      { keys: ["M"], label: "motor & lastik sesini aç / kapat" },
      { keys: ["R"], label: "son kapıya dön" },
    ],
    accent: "#9333ea",
    tint: "#f3e8ff",
  },
  {
    slug: "f16",
    title: "F-16",
    subtitle: "Gün batımında çatıların üstünden alçak uçuş",
    description:
      "Şehri özgürce keşfet; binaların arasından ve kanal köprülerinin altından süzül.",
    goal: "İstersen sarı başlangıç halkasından geçerek süreli bir rotaya katıl. Halkaları sırayla geç, kombonu büyüt ve madalya kazan.",
    controls: [
      { keys: ["Fare"], label: "nişan al, uçak oraya döner (önce ekrana tıkla)" },
      { keys: ["↑", "↓", "←", "→"], label: "doğrudan kumanda" },
      { keys: ["A", "D"], label: "dümen: kanat yatırmadan burnu kaydırır (halkaya ince ayar)" },
      { keys: ["W", "S"], label: "gaz" },
      { keys: ["Shift"], label: "afterburner" },
      { keys: ["Space"], label: "tonoz" },
      { keys: ["C"], label: "kokpit (fareyle aynı şekilde uçulur)" },
      { keys: ["F"], label: "en yakın rotayı işaretle / seçili rotayı iptal et" },
    ],
    accent: "#0284c7",
    tint: "#e0f2fe",
  },
  {
    slug: "traffic",
    title: "Makas",
    subtitle: "Gece otobanında direksiyon başında makas",
    description:
      "Gece otobanında şerit değiştir, arabaların arasından makas at. Yakın geçiş bonusu, kombo çarpanı; çarparsan hız ve kombo gider.",
    goal: "Arabaların dibinden geç, komboyu kaybetmeden mesafe yap.",
    controls: [
      { keys: ["A", "D"], label: "şerit değiştir" },
      { keys: ["W"], label: "gaz" },
      { keys: ["S"], label: "fren" },
      { keys: ["Shift"], label: "nitro" },
      { keys: ["F"], label: "selektör: öndeki araç yol verir" },
      { keys: ["H"], label: "korna" },
    ],
    accent: "#d97706",
    tint: "#fef3c7",
  },
];

export function getGame(slug: string): GameInfo | undefined {
  return GAMES.find((g) => g.slug === slug);
}
