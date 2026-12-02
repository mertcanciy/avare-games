type ScoreImage = {
  board: string;
  title: string;
  player: string;
  score: number;
  rank?: number;
};

const format = (n: number) => n.toLocaleString("tr-TR");
const scoreLabel = (rank?: number) => rank === undefined ? "BU TURDA" : "TOPLAM PUAN";

function imageTheme() {
  const styles = getComputedStyle(document.documentElement);
  const read = (key: string) => styles.getPropertyValue(key).trim();
  const display = read("--font-archivo").split(",")[0] || "sans-serif";
  const sans = read("--font-grotesk").split(",")[0] || "sans-serif";
  return {
    display: (size: number) => `900 ${size}px ${display}`,
    body: (size: number) => `700 ${size}px ${sans}`,
    paper: read("--paper"),
    ink: read("--ink"),
    muted: read("--muted-ink"),
    red: read("--red"),
    line: read("--line"),
    soft: read("--soft"),
  };
}

export async function loadScoreImageFonts(sample: string) {
  const { display, body } = imageTheme();
  await Promise.all([
    document.fonts.load(display(116), `avare 0123456789. ${sample}`),
    document.fonts.load(body(42), `OYUNCU BU TURDA TOPLAM PUAN SIRA ${sample} ${window.location.origin} #0123456789.`),
  ]);
}

function createScoreImage({ board, title, player, score, rank }: ScoreImage) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const theme = imageTheme();

  const text = (value: string, font: string, color: string, x: number, y: number, maxWidth = 912) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, maxWidth);
  };
  const disc = (radius: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(892, 177, radius, 0, 2 * Math.PI);
    ctx.fill();
  };

  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = theme.red;
  ctx.fillRect(0, 0, 1080, 14);
  disc(104, theme.ink);
  for (const radius of [88, 76, 64, 52]) {
    ctx.strokeStyle = "#383838";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(892, 177, radius, 0, 2 * Math.PI);
    ctx.stroke();
  }
  disc(37, theme.red);
  disc(6, theme.paper);

  text("avare", theme.display(64), theme.ink, 84, 164);
  text(title, theme.display(116), theme.ink, 84, 373);

  ctx.fillStyle = theme.soft;
  ctx.beginPath();
  ctx.roundRect(84, 438, 912, 284, 32);
  ctx.fill();
  text(scoreLabel(rank), theme.body(31), theme.muted, 132, 521);
  text(format(score), theme.display(132), theme.red, 132, 659, 816);

  text("OYUNCU", theme.body(29), theme.muted, 84, 806);
  text(player, theme.body(48), theme.ink, 84, 867, rank === undefined ? 912 : 654);
  if (rank !== undefined) {
    text("SIRA", theme.body(29), theme.muted, 790, 806, 206);
    text(`#${format(rank)}`, theme.body(48), theme.ink, 790, 867, 206);
  }
  ctx.fillStyle = theme.line;
  ctx.fillRect(84, 927, 912, 2);
  text(window.location.origin, theme.body(36), theme.ink, 84, 998);

  // Encode synchronously so navigator.share runs in the same user gesture.
  const png = canvas.toDataURL("image/png");
  const bytes = Uint8Array.from(atob(png.slice(png.indexOf(",") + 1)), (byte) => byte.charCodeAt(0));
  return new File([bytes], `avare-${board}-skor.png`, { type: "image/png" });
}

export async function shareScoreImage(score: ScoreImage) {
  const file = createScoreImage(score);
  const data = { files: [file] };
  try {
    if (navigator.share && navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
  }
  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
