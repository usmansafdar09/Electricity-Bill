/**
 * Share the split as a picture.
 *
 * PRIVACY: the picture is drawn from the split only (group names, percentages
 * and, if the user ticks it, rupee amounts). Name, address, consumer ID and
 * meter numbers are never collected by this app, so they cannot appear.
 * Drawn on a canvas on the device; nothing is uploaded.
 */
export interface ShareLegendRow { label: string; pct: number; amount: string | null; color: string }
export interface ShareImageData {
  rtl: boolean;
  title: string;
  subtitle: string;
  legend: ShareLegendRow[];
  centerTop: string;
  centerBottom: string;
  hundredTitle: string;
  hundredSub: string;
  squares: { color: string; count: number }[]; // counts add up to 100
  footer: string;
}

const W = 1080;
const H = 1620;
const FONT = '"Segoe UI", "Noto Naskh Arabic", Tahoma, Arial, sans-serif';

export async function makeShareImage(d: ShareImageData): Promise<Blob> {
  // Make sure web fonts and Urdu glyphs are ready before drawing.
  await document.fonts?.ready;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const x = c.getContext("2d")!;
  x.direction = d.rtl ? "rtl" : "ltr";
  // Mirror the layout for right-to-left languages.
  const X = (v: number) => (d.rtl ? W - v : v);
  const startAlign: CanvasTextAlign = d.rtl ? "right" : "left";
  const endAlign: CanvasTextAlign = d.rtl ? "left" : "right";

  const text = (s: string, px: number, color: string, vx: number, y: number, align: CanvasTextAlign, bold = false) => {
    x.font = `${bold ? "700 " : ""}${px}px ${FONT}`;
    x.fillStyle = color;
    x.textAlign = align;
    x.textBaseline = "alphabetic";
    x.fillText(s, X(vx), y);
  };
  const wrap = (s: string, px: number, maxW: number, bold = false): string[] => {
    x.font = `${bold ? "700 " : ""}${px}px ${FONT}`;
    const words = s.split(" ");
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? cur + " " + w : w;
      if (x.measureText(next).width > maxW && cur) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  };
  const card = (y: number, h: number) => {
    x.fillStyle = "#ffffff";
    x.beginPath();
    x.roundRect(40, y, W - 80, h, 32);
    x.fill();
  };

  // Background and header band
  x.fillStyle = "#f1f5f9";
  x.fillRect(0, 0, W, H);
  const g = x.createLinearGradient(0, 0, W, 260);
  g.addColorStop(0, "#0a3d73");
  g.addColorStop(1, "#1060b0");
  x.fillStyle = g;
  x.fillRect(0, 0, W, 270);
  let ty = 110;
  for (const line of wrap(d.title, 54, W - 160, true)) { text(line, 54, "#ffffff", 80, ty, startAlign, true); ty += 66; }
  text(d.subtitle, 30, "rgba(255,255,255,.85)", 80, ty + 6, startAlign);

  // Donut + legend card
  card(310, 640);
  const cx = X(300), cy = 630, R = 150, LW = 58;
  const total = d.legend.reduce((a, r) => a + Math.max(r.pct, 0), 0) || 1;
  let a0 = -Math.PI / 2;
  for (const r of d.legend) {
    const sweep = (Math.max(r.pct, 0) / total) * Math.PI * 2;
    if (sweep <= 0) continue;
    x.beginPath();
    x.arc(cx, cy, R, a0, a0 + sweep - 0.02);
    x.strokeStyle = r.color;
    x.lineWidth = LW;
    x.stroke();
    a0 += sweep;
  }
  x.textAlign = "center";
  x.font = `26px ${FONT}`;
  x.fillStyle = "#5d6b7a";
  x.fillText(d.centerTop, cx, cy - 6);
  x.font = `700 40px ${FONT}`;
  x.fillStyle = "#0a3d73";
  x.fillText(d.centerBottom, cx, cy + 40);

  let ly = 400;
  for (const r of d.legend) {
    x.fillStyle = r.color;
    x.beginPath();
    x.roundRect(X(520) - (d.rtl ? 30 : 0), ly - 26, 30, 30, 8);
    x.fill();
    text(r.label, 34, "#14202e", 570, ly, startAlign);
    text(`${Math.round(r.pct)}%`, 36, "#0a3d73", 1000, ly, endAlign, true);
    if (r.amount) text(r.amount, 26, "#5d6b7a", 570, ly + 36, startAlign);
    ly += r.amount ? 100 : 78;
  }

  // Rs 100 card
  card(990, 470);
  text(d.hundredTitle, 40, "#0a3d73", 80, 1055, startAlign, true);
  const sq = 28, gap = 6;
  let idx = 0;
  const flat: string[] = [];
  for (const s of d.squares) for (let i = 0; i < s.count; i++) flat.push(s.color);
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 10; col++) {
      x.fillStyle = flat[idx++] ?? "#e8f1fa";
      const px = 80 + col * (sq + gap);
      x.beginPath();
      x.roundRect(d.rtl ? W - px - sq : px, 1090 + row * (sq + gap), sq, sq, 6);
      x.fill();
    }
  }
  let sy = 1130;
  for (const line of wrap(d.hundredSub, 30, 520)) { text(line, 30, "#5d6b7a", 500, sy, startAlign); sy += 42; }

  // Footer
  let fy = 1520;
  for (const line of wrap(d.footer, 26, W - 160)) { text(line, 26, "#5d6b7a", 80, fy, startAlign); fy += 36; }

  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("image failed"))), "image/png"),
  );
}

/** Share with the system sheet when possible, else download the picture. */
export async function shareOrDownload(blob: Blob, title: string): Promise<"shared" | "downloaded"> {
  const file = new File([blob], "bill-split.png", { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: ShareImageData | { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return "shared"; // user closed the sheet
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "bill-split.png";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "downloaded";
}
