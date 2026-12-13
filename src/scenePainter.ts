import type { Scene } from "./sceneIntent";

type Brush = CanvasRenderingContext2D;
const turn = 2 * Math.PI;
// Zenith, horizon, lower sky and the dark theme equivalents.
export const skies: Record<Scene["kind"], string[]> = {
  sunny: ["#9ed6fa", "#fffdf2", "#ffe8b5", "#234868", "#2a3647", "#504334"],
  night: ["#929ed3", "#e8edff", "#c0cfec", "#0e1738", "#1a294e", "#35416a"],
  cloudy: ["#a7cfee", "#f3f9ff", "#c8e1f1", "#29455b", "#243545", "#324b62"],
  overcast: ["#a8b7ca", "#e5ebf2", "#c5d2dd", "#303947", "#242d3e", "#364153"],
  rain: ["#8fb4c9", "#daeaf0", "#a0c6d2", "#1b3445", "#243444", "#21465a"],
  downpour: ["#809fbf", "#d5e5ef", "#92b1cc", "#102a44", "#243649", "#1d4053"],
  storm: ["#848eaf", "#d9deed", "#9ca9c8", "#171a37", "#292e4b", "#202941"],
  snow: ["#94bbda", "#e3f1fb", "#b5d2ed", "#19334e", "#2a4561", "#345976"],
  fog: ["#b4c8ce", "#edf2f2", "#b9cccf", "#3b4852", "#303c48", "#354751"],
  wind: ["#9dd9d2", "#eff9ec", "#c9e3cb", "#163e48", "#24373d", "#34534a"],
  christmas: ["#85bcb5", "#f0f7f1", "#99c7b7", "#103536", "#203b3f", "#17433d"],
  "new-year": [
    "#b1a4e7",
    "#fbf4ff",
    "#efc69e",
    "#201a47",
    "#33294a",
    "#4e3152",
  ],
  "spring-festival": [
    "#f6b39d",
    "#fff3df",
    "#f9c998",
    "#501a29",
    "#41212c",
    "#68282c",
  ],
};

function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const light = c.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + "00");
  c.fillStyle = light;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function orb(c: Brush, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, turn);
  c.fill();
}

function winterHills(
  c: Brush,
  w: number,
  h: number,
  dark: boolean,
  christmas: boolean,
) {
  const ink = christmas
    ? dark
      ? "#062528"
      : "#397d73"
    : dark
      ? "#102c48"
      : "#5a8fb9";
  for (let layer = 0; layer < 3; layer++) {
    c.fillStyle = ink;
    c.globalAlpha = 0.12 + layer * 0.055;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w + 3; x += 3) {
      const valley = Math.sin((x / w) * Math.PI);
      const y =
        h -
        (1 - valley * 0.85) *
          (118 -
            layer * 30 +
            14 * Math.sin(x / 61 + layer * 2) +
            6 * Math.sin(x / 19) +
            Math.random() * 3);
      c.lineTo(x, y);
    }
    c.lineTo(w, h);
    c.fill();
  }
  for (const edge of [0, w]) {
    for (let i = 0; i < 28; i++) {
      const offset = Math.random() ** 1.6 * w * 0.27;
      const x = edge === 0 ? offset : w - offset;
      const size = (30 + Math.random() * 83) * (1 - offset / (w * 0.31));
      c.globalAlpha = 0.12 + size / 410;
      c.fillStyle = ink;
      for (let row = 0; row < 8; row++) {
        const y = h - size + row * size * 0.115;
        const span = size * (0.052 + row * 0.018);
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x - span, y + 0.26 * size);
        c.lineTo(x, y + 0.21 * size);
        c.lineTo(x + span, y + 0.26 * size);
        c.fill();
      }
    }
  }
  c.globalAlpha = 1;
}

function lantern(
  c: Brush,
  x: number,
  length: number,
  scale: number,
  time: number,
) {
  c.save();
  c.translate(x, 0);
  c.rotate(Math.sin(time * 1.7 + x) * 0.065);
  c.scale(scale, scale);
  c.fillStyle = "#b56036";
  c.fillRect(-0.65, 0, 1.3, length);
  c.translate(0, length + 18);
  glow(c, 0, 0, 55, "#ffae4375");
  const silk = c.createRadialGradient(-3, 1, 1, 0, 0, 24);
  silk.addColorStop(0, "#ffcf69");
  silk.addColorStop(0.42, "#fa5e2d");
  silk.addColorStop(1, "#ab0f20");
  c.fillStyle = silk;
  c.beginPath();
  c.ellipse(0, 0, 23, 18, 0, 0, turn);
  c.fill();
  c.strokeStyle = "#ffca6899";
  c.lineWidth = 0.85;
  for (const radius of [6, 14, 20]) {
    c.beginPath();
    c.ellipse(0, 0, radius, 18, 0, 0, turn);
    c.stroke();
  }
  c.fillStyle = "#dfa047";
  for (const y of [-19, 16]) c.fillRect(-8, y, 16, 3);
  c.fillRect(-0.8, 19, 1.6, 7);
  orb(c, 0, 26, 2.5, "#ffbf4d");
  c.strokeStyle = "#ce3425";
  for (let i = -3; i <= 3; i++) {
    c.beginPath();
    c.moveTo(i * 0.55, 29);
    c.lineTo(i + Math.sin(time * 2) * 2, 47);
    c.stroke();
  }
  c.restore();
}

function fireworks(
  c: Brush,
  t: number,
  w: number,
  h: number,
  spring: boolean,
  dark: boolean,
) {
  const colors = spring
    ? ["#e94b2f", "#ffbb3c", "#ffdf85"]
    : ["#ffa544", "#c773ec", "#68acf7", "#f46595"];
  const newest = Math.floor(t / 1.05);
  for (let i = Math.max(0, newest - 2); i <= newest; i++) {
    const age = t - i * 1.05;
    if (age < 0 || age > 2.4) continue;
    const x = w * [0.78, 0.26, 0.61, 0.88, 0.13][i % 5],
      y = h * [0.25, 0.15, 0.41, 0.48, 0.58][i % 5];
    const color = colors[i % colors.length];
    const radius = Math.min(w, h) * (0.16 + 0.045 * (i % 3));
    glow(c, x, y, radius, color + "20");
    for (let j = 0; j < 62; j++) {
      const a = j * 2.39996 + i;
      const speed = radius * (0.58 + 0.42 * Math.sin(j * 12.7) ** 2);
      const length = speed * (1 - Math.exp(-age * 2.1));
      const endX = x + Math.cos(a) * length;
      const endY = y + Math.sin(a) * length + age * age * 15;
      c.globalAlpha =
        (1 - age / 2.4) *
        (dark ? 0.9 : 0.75) *
        (0.7 + 0.3 * Math.cos(age * 11 + j));
      c.strokeStyle = color;
      c.lineWidth = 1.15;
      c.beginPath();
      c.moveTo(endX, endY);
      const trail = Math.min(length, speed * Math.exp(-age * 2) * 0.42);
      c.lineTo(
        endX - Math.cos(a) * trail,
        endY - Math.sin(a) * trail - age * 5,
      );
      c.stroke();
      orb(c, endX, endY, 1.35, j % 3 === 0 ? "#fff7cc" : color);
    }
  }
  c.globalAlpha = 1;
}

function skyTexture(w: number, h: number, kind: Scene["kind"], dark: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = w * 2;
  canvas.height = h * 2;
  const c = canvas.getContext("2d")!;
  c.scale(2, 2);
  const colors = skies[kind].slice(dark ? 3 : 0);
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, colors[0]);
  sky.addColorStop(0.54, colors[1]);
  sky.addColorStop(1, colors[2]);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  // A broad, softly feathered reading area leaves the scenery clear at the edges.
  c.save();
  c.translate(w * 0.46, h * 0.45);
  c.scale(w, h);
  glow(c, 0, 0, 0.7, dark ? "#121924a6" : "#ffffffdf");
  c.restore();
  if (kind === "snow" || kind === "christmas")
    winterHills(c, w, h, dark, kind === "christmas");
  if (kind === "night") {
    const x = w * 0.61,
      y = 77;
    glow(c, x, y, 88, "#f5f6ff92");
    c.fillStyle = "#fffee7";
    c.beginPath();
    c.arc(x, y, 24, 0.36, 4.36);
    c.bezierCurveTo(x - 18, y - 1, x + 3, y + 12, x + 22.5, y + 8.5);
    c.fill();
  }
  if (kind === "spring-festival") {
    for (let i = 0; i < 5; i++) {
      c.beginPath();
      c.moveTo(0, h - 56 - i * 6);
      c.bezierCurveTo(w * 0.25, h + 30, w * 0.75, h + 40, w, h - 73 - i * 7);
      c.lineTo(w, h);
      c.lineTo(0, h);
      c.closePath();
      c.fillStyle = "#d0352118";
      c.fill();
      c.lineWidth = 0.7;
      c.strokeStyle = "#f3ad4d8c";
      c.stroke();
    }
  }
  return canvas;
}

export function paintScene(
  back: HTMLCanvasElement,
  front: HTMLCanvasElement,
  scene: Scene,
  dark: boolean,
  reducedMotion: boolean,
) {
  const w = Math.max(1, back.clientWidth),
    h = Math.max(1, back.clientHeight);
  const ratio = Math.min(devicePixelRatio, 2);
  const { kind, strength } = scene;
  const [c, near] = [back, front].map((canvas) => {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(ratio, ratio);
    return ctx;
  });
  const sky = skyTexture(w, h, kind, dark);
  const rain = kind === "rain" || kind === "downpour" || kind === "storm";
  const snow = kind === "snow" || kind === "christmas";
  const cloud =
    kind === "fog" || kind === "cloudy" || kind === "overcast" || rain;
  const party = kind === "spring-festival" || kind === "new-year";
  const count = rain ? (kind === "rain" ? 125 : 260) : snow ? 195 : 84;
  const points = Array.from({ length: Math.ceil(count * strength) }, () => ({
    x: Math.random(),
    y: Math.random(),
    speed: 0.38 + Math.random() * 0.95,
    phase: Math.random() * turn,
  }));
  const haze = document.createElement("canvas");
  if (cloud) {
    haze.width = 512;
    haze.height = 184;
    const ctx = haze.getContext("2d")!;
    for (let i = 0; i < 46; i++) {
      glow(
        ctx,
        85 + Math.random() * 342,
        70 + Math.random() * 52,
        32 + Math.random() * 42,
        dark ? "#b6d2e521" : kind === "storm" ? "#4658861a" : "#ffffff4a",
      );
    }
  }
  return (t: number) => {
    near.clearRect(0, 0, w, h);
    c.drawImage(sky, 0, 0, w, h);
    if (cloud) {
      for (let i = 0; i < 8; i++) {
        const x = ((i * 243 + t * (7 + i * 2)) % (w + 520)) - 520;
        const y = kind === "fog" ? (h * i) / 8 - 73 : (i % 3) * 46 - 91;
        c.globalAlpha = kind === "fog" ? 0.54 : 0.72;
        c.drawImage(haze, x, y, kind === "fog" ? 750 : 510, 185);
      }
      c.globalAlpha = 1;
    }
    if (kind === "sunny") {
      const x = w * 0.61,
        y = 68;
      glow(c, x, y, 175 + 10 * Math.sin(t), "#ffca5baf");
      c.save();
      c.translate(x, y);
      c.rotate(0.035 * t);
      const ray = c.createLinearGradient(0, 0, 0, 230);
      ray.addColorStop(0, "#fffbd253");
      ray.addColorStop(1, "#fffbd200");
      c.fillStyle = ray;
      for (let i = 0; i < 18; i++) {
        c.rotate(turn / 18);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(-13, 230);
        c.lineTo(18, 230);
        c.fill();
      }
      c.restore();
      glow(c, x, y, 56, "#fffbe5");
      orb(c, x, y, 24, "#fffce7");
    }
    if (kind === "storm" && !reducedMotion) {
      const cycle = t % 11;
      for (const [at, origin] of [
        [1.3, 0.75],
        [4.7, 0.32],
        [7.35, 0.61],
      ]) {
        if (Math.abs(cycle - at) > 0.45) continue;
        c.save();
        c.globalAlpha = Math.exp(-((cycle - at) ** 2) / 0.032) * 0.6;
        c.translate(w * origin, 0);
        glow(c, 0, 32, 150, "#f6f0ff");
        c.strokeStyle = "#f6faff";
        c.shadowBlur = 8;
        c.shadowColor = "#c2dcff";
        c.lineWidth = 1.3;
        c.beginPath();
        for (let step = 0; step < 20; step++) {
          const x =
            -step * 3 + Math.sin(step * at * 2) * 6 + (step > 9 ? 18 : 0);
          c.lineTo(x, step * 8);
          if (step === 6 || step === 12) {
            c.lineTo(x + 10, step * 8 + 18);
            c.lineTo(x + 7, step * 8 + 20);
            c.lineTo(x + 18, step * 8 + 31);
            c.moveTo(x, step * 8);
          }
        }
        c.stroke();
        c.restore();
      }
    }
    if (kind === "christmas") {
      const cord = (x: number) => -10 + 40 * Math.sin((Math.PI * x) / w) ** 2;
      c.strokeStyle = "#28695496";
      c.lineWidth = 1.3;
      c.beginPath();
      for (let x = 0; x <= w; x += 2) c.lineTo(x, cord(x));
      c.stroke();
      for (let i = 0; i < 23; i++) {
        const x = (w * (i + 0.5)) / 23,
          y = cord(x) + 4;
        const color = ["#ed6555", "#ffbc37", "#32b094", "#ffb743"][i % 4];
        c.globalAlpha = 0.78 + 0.22 * Math.sin(t * 2.4 + i);
        glow(c, x, y, 15, color + "cc");
        orb(c, x, y, 3.4, color);
        orb(c, x - 0.7, y, 1.6, "#fff2cc");
      }
      c.globalAlpha = 1;
    }
    if (party) fireworks(c, t, w, h, kind === "spring-festival", dark);
    if (kind === "spring-festival") {
      lantern(c, w * 0.63, 51, 1.04, t);
      lantern(c, w * 0.54, 100, 0.71, t);
      lantern(c, 13, 73, 0.52, t);
    }
    for (const p of points) {
      const x = p.x * w,
        y = p.y * h;
      if (rain) {
        const speed = (kind === "rain" ? 305 : 540) * p.speed;
        const py = ((y + t * speed) % (h + 40)) - 20;
        const slope = kind === "storm" ? 0.39 : 0.12;
        const px = (x - py * slope + w) % w;
        const layer = p.speed > 1.13 ? near : c;
        layer.strokeStyle = dark ? "#b9e3ff6a" : "#4877a349";
        layer.lineWidth = 0.35 + p.speed * 0.56;
        layer.beginPath();
        layer.moveTo(px, py);
        layer.lineTo(px + slope * speed * 0.03, py - speed * 0.03);
        layer.stroke();
        if (py >= 0 && py < 43) {
          layer.strokeStyle = dark ? "#c0e8ff62" : "#31628a44";
          layer.beginPath();
          layer.ellipse(
            px,
            h - 4 - p.phase * 5,
            py * 0.23,
            py * 0.05,
            0,
            0,
            turn,
          );
          layer.stroke();
        }
      } else if (snow) {
        const px =
          x + 13 * Math.sin(t * p.speed + p.phase) + 15 * Math.sin(t * 0.78);
        const py = ((y + t * 42 * p.speed) % (h + 8)) - 4;
        if (p.speed > 1.17) glow(near, px, py, 5, "#ffffffce");
        else orb(c, px, py, 1.55 * p.speed, "#ffffffdc");
      } else if (kind === "night" || party || kind === "sunny") {
        const py = party ? (y + h - ((t * 18 * p.speed) % h)) % h : y;
        c.globalAlpha = 0.52 + 0.45 * Math.sin(t * 2 + p.phase);
        orb(c, x, py, p.speed * 1.45, party ? "#ffbf51" : "#fff");
        if (p.speed > 1.15)
          glow(c, x, py, 7, party ? "#ffd680b0" : "#ffffffb0");
        c.globalAlpha = 1;
      }
    }
  };
}
