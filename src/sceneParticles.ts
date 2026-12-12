import type { Scene } from "./sceneIntent";

export type ParticleKind = "flake" | "leaf" | "paper";

export function particleKind(kind: Scene["kind"]): ParticleKind | undefined {
  if (kind === "snow" || kind === "christmas") return "flake";
  if (kind === "wind") return "leaf";
  if (kind === "new-year") return "paper";
}

// The same artwork and trajectories are used by both renderers.
export function particleArt(kind: ParticleKind) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 128;
  const ctx = tile.getContext("2d")!;
  ctx.translate(64, 64);
  if (kind === "flake") {
    ctx.lineCap = "round";
    ctx.lineWidth = 6;
    ctx.strokeStyle = "white";
    ctx.shadowColor = "#5090bc";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let arm = 0; arm < 6; arm++) {
      ctx.rotate(Math.PI / 3);
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 54);
      for (const y of [20, 35]) {
        ctx.moveTo(-12, y + 11);
        ctx.lineTo(0, y);
        ctx.lineTo(12, y + 11);
      }
    }
    ctx.stroke();
  } else if (kind === "leaf") {
    const green = ctx.createLinearGradient(-52, -40, 56, 36);
    green.addColorStop(0, "#e8de79");
    green.addColorStop(0.5, "#89ba69");
    green.addColorStop(1, "#388363");
    ctx.fillStyle = green;
    ctx.beginPath();
    ctx.moveTo(-56, 15);
    ctx.bezierCurveTo(-26, -44, 18, -18, 56, -26);
    ctx.bezierCurveTo(40, 8, 22, 51, -56, 15);
    ctx.fill();
    ctx.strokeStyle = "#fcffcad0";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-62, 18);
    ctx.quadraticCurveTo(8, 0, 46, -20);
    ctx.stroke();
  } else {
    const sheen = ctx.createLinearGradient(0, -52, 0, 52);
    sheen.addColorStop(0, "#aaa");
    sheen.addColorStop(0.45, "#fff");
    sheen.addColorStop(1, "#ccc");
    ctx.fillStyle = sheen;
    ctx.fillRect(-26, -54, 52, 108);
  }
  return tile;
}

export function particleMotion(kind: ParticleKind, strength: number) {
  const count = Math.round({ flake: 58, leaf: 18, paper: 66 }[kind] * strength);
  const colors = ["#ffb833", "#f07891", "#6eb7eb", "#9873dd", "#eda43b"];
  const particles = Array.from({ length: count }, (_, i) => ({
    x: 0,
    y: 0,
    z: 0,
    angle: 0,
    tilt: 0,
    size: (kind === "paper" ? 14 : 23) * (0.55 + Math.random() * 0.7),
    color: kind === "paper" ? colors[i % colors.length] : "#ffffff",
    u: Math.random(),
    v: Math.random(),
    depth: 0.6 + Math.random() * 1.65,
    phase: Math.random() * 6.28,
    speed: 0.55 + Math.random() * 0.9,
  }));
  const wrap = (value: number, extent: number) =>
    ((((value + 40) % (extent + 80)) + (extent + 80)) % (extent + 80)) - 40;
  function update(t: number, width: number, height: number) {
    const gust = 25 * Math.sin(t * 1.3) + 10 * Math.sin(t * 2.4);
    for (const p of particles) {
      const phase = p.phase + t * p.speed;
      p.z = p.depth + 0.12 * Math.sin(phase);
      const drift = 16 * Math.sin(phase * 1.5) + gust;
      const wind = kind === "leaf";
      const fall = kind === "paper" ? 104 : 55;
      p.x = wrap(
        p.u * width + (drift + t * p.speed * (wind ? 175 : 13)) / p.depth,
        width,
      );
      p.y = wrap(
        p.v * height +
          (wind
            ? 45 * Math.sin(phase * 2) + t * 12
            : (t * p.speed * fall) / p.depth),
        height,
      );
      p.angle = phase * (wind ? 2 : 0.8);
      p.tilt = Math.sin(phase * 2.1) * (kind === "flake" ? 0.85 : 1.7);
    }
  }
  return { particles, update };
}
