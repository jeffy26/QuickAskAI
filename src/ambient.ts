import type { motionThemes } from "./types";
type Motion = keyof typeof motionThemes;
type Brush = CanvasRenderingContext2D;
const tau = 2 * Math.PI;
const palettes: Record<Motion, string[]> = {
  aurora: ["#172957", "#484b9f", "#319dba", "#73ecc6"],
  ripple: ["#9fd1ce", "#348d9b", "#225778", "#e8fff7"],
  mesh: ["#ffd4be", "#ed9cab", "#8b81d2", "#fff7ca"],
  firefly: ["#132e36", "#20574c", "#64865b", "#ffe99b"],
  contour: ["#cec5ef", "#8fa1dc", "#5653a5", "#f7f6ff"],
  prism: ["#526cad", "#cf8faf", "#ffbc84", "#fff6dc"],
};

function halo(c: Brush, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + "00");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// Design in a 720-unit coordinate space for matching picker swatches and panels.
export function paintAmbient(c: Brush, kind: Motion, t: number) {
  const w = 720,
    h = (w * c.canvas.height) / c.canvas.width;
  const [top, mid, base, light] = palettes[kind];
  c.save();
  c.scale(c.canvas.width / w, c.canvas.width / w);
  const sky = c.createLinearGradient(0, 0, w, h);
  sky.addColorStop(0, top);
  sky.addColorStop(0.52, mid);
  sky.addColorStop(1, base);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  switch (kind) {
    case "aurora":
      for (let i = 0; i < 3; i++) {
        const band = c.createLinearGradient(0, -h * 0.55, 0, 0);
        band.addColorStop(0, "#9ee4ff00");
        band.addColorStop(0.86, [light, "#b38fff", "#73deff"][i] + "63");
        band.addColorStop(1, "#f4feff0a");
        c.fillStyle = band;
        for (let x = 0; x < w; x += 4) {
          const y =
            h *
            (0.54 +
              0.14 * i +
              0.15 * Math.sin(t * 0.42 + x / 127 + i) +
              0.07 * Math.cos(x / 70 - t * 0.33));
          c.save();
          c.translate(x, y);
          c.globalAlpha = 0.72 + 0.18 * Math.sin(x / 24 + t * 0.4);
          c.fillRect(0, -h * 0.55, 4.1, h * 0.55);
          c.restore();
        }
      }
      break;
    case "ripple":
      halo(c, 190 + 50 * Math.sin(t * 0.3), h * 0.28, 300, "#e6ffe8ad");
      for (let i = 0; i < 7; i++) {
        const age = (t / 9 + i / 7) % 1;
        const x = [165, 550, 340][i % 3],
          y = h * [0.3, 0.7, 0.56][i % 3];
        c.globalAlpha = 0.68 * Math.sin(age * Math.PI);
        for (const offset of [0, 7, 15]) {
          const r = age * 297 + offset;
          c.beginPath();
          c.ellipse(x, y, r, r * 0.48, -0.19, 0, tau);
          c.strokeStyle = offset === 7 ? "#14467866" : light;
          c.lineWidth = offset === 0 ? 2.3 : 1;
          c.stroke();
        }
      }
      break;
    case "mesh":
      for (let i = 0; i < 5; i++) {
        halo(
          c,
          w * (0.5 + 0.47 * Math.sin(i * 2.4 + t * 0.24)),
          h * (0.48 + 0.5 * Math.cos(i * 1.42 + t * 0.33)),
          340,
          [light, base, "#a3dced", top, "#ffa8c7"][i],
        );
      }
      break;
    case "firefly":
      halo(c, 500, h * 0.7, 350, "#cab87552");
      for (let i = 0; i < 62; i++) {
        const x = ((i * 233.3) % w) + 28 * Math.sin(t * 0.41 + i);
        const y = h * ((i * 0.618) % 1) + 21 * Math.cos(t * 0.62 + i * 3);
        c.globalAlpha = 0.58 + 0.42 * Math.cos(i + t * 0.93);
        halo(c, x, y, 9 + (i % 14), light + "99");
        c.beginPath();
        c.arc(x, y, 1 + (i % 3) * 0.67, 0, tau);
        c.fillStyle = light;
        c.fill();
      }
      break;
    case "contour":
      for (let i = 0; i < 34; i++) {
        c.beginPath();
        for (let x = 0; x <= w; x += 6) {
          const y =
            h *
            (i / 24 -
              0.16 +
              0.18 * Math.sin(x / 114 + t * 0.36 + i / 11) +
              0.085 * Math.cos(x / 62 - t * 0.24 + i / 13));
          c.lineTo(x, y);
        }
        c.strokeStyle = light + "99";
        c.lineWidth = i % 6 === 0 ? 2 : 0.95;
        c.stroke();
      }
      break;
    case "prism":
      for (let i = 0; i < 7; i++) {
        const x = w * (0.48 + 0.62 * Math.sin(i * 2.5 + t * 0.19));
        c.save();
        c.translate(x, h * 0.5);
        c.rotate(0.6 + Math.sin(i + t * 0.2) * 0.34);
        const edge = c.createLinearGradient(-145, 0, 75, 0);
        edge.addColorStop(0, light + "00");
        edge.addColorStop(0.64, light + "70");
        edge.addColorStop(0.66, "#7d65a248");
        edge.addColorStop(1, "#7551af00");
        c.fillStyle = edge;
        c.fillRect(-145, -h - 300, 220, 2 * h + 600);
        c.restore();
      }
      break;
  }
  c.restore();
}
