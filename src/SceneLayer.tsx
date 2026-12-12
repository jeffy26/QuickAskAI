import { useCallback, useEffect, useRef, useState } from "react";
import type { Message } from "./types";
import { matchScene, sceneIntent, type Scene } from "./sceneIntent";
import { paintScene } from "./scenePainter";
import { particleArt, particleKind, particleMotion } from "./sceneParticles";
import type { createParticleRenderer } from "./scene3d";
import "./scene.css";

const duration = 10_000;
type Playing = Scene & { requestId: string };

export function useReplyScene(latest?: Message) {
  const pending = useRef<{
    requestId: string;
    intent: ReturnType<typeof sceneIntent>;
  } | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const clearScene = useCallback(() => {
    pending.current = null;
    setPlaying(null);
  }, []);

  const beginTurn = (requestId: string, question: string) => {
    const intent = sceneIntent(question);
    pending.current = intent ? { requestId, intent } : null;
  };

  useEffect(() => {
    const hidden = () => {
      if (document.hidden) clearScene();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [clearScene]);

  useEffect(() => {
    if (!latest || latest.role !== "assistant") return;
    const { requestId, status, content } = latest;
    if (
      status &&
      ["error", "not_sent", "interrupted", "uncertain"].includes(status)
    ) {
      if (
        requestId === pending.current?.requestId ||
        requestId === playing?.requestId
      )
        clearScene();
      return;
    }
    const turn = pending.current;
    if (!turn || turn.requestId !== requestId || document.hidden) return;
    const complete = status === "complete";
    const scene = matchScene(turn.intent, content, complete);
    if (scene || complete) pending.current = null;
    if (scene) setPlaying({ ...scene, requestId });
  }, [latest?.requestId, latest?.content, latest?.status, playing, clearScene]);

  const leaving = !!playing && latest?.requestId !== playing.requestId;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(
      () => setPlaying(null),
      leaving ? 240 : duration,
    );
    return () => window.clearTimeout(timer);
  }, [playing, leaving]);

  return { playing, leaving, beginTurn, clearScene };
}

export function SceneLayer({ scene }: { scene: Playing }) {
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const spatial = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sky = back.current!;
    const near = front.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const started = performance.now();
    const host = spatial.current!;
    const kind = particleKind(scene.kind);
    const art = kind && particleArt(kind);
    const motion = kind && particleMotion(kind, scene.strength);
    let gpu: ReturnType<typeof createParticleRenderer>;
    let disposed = false;
    if (art && motion && !reduced.matches) {
      import("./scene3d")
        .then(({ createParticleRenderer }) => {
          if (!disposed && !reduced.matches)
            gpu = createParticleRenderer(host, art, motion.particles);
        })
        .catch(() => {
          // The 2D renderer continues on devices without a working WebGL context.
        });
    }
    let frame = 0;
    const render = () => {
      cancelAnimationFrame(frame);
      const theme = document.documentElement.dataset.theme;
      const background = paintScene(
        sky,
        near,
        scene,
        theme === "dark" || (theme === "system" && dark.matches),
      );
      const width = sky.clientWidth,
        height = sky.clientHeight;
      const ctx = near.getContext("2d")!;
      const draw = (t: number) => {
        if (!width || !height) return;
        background(t);
        if (!art || !motion) return;
        motion.update(t, width, height);
        if (gpu?.draw(width, height)) return;
        for (const particle of motion.particles) {
          const size = particle.size / particle.z;
          ctx.save();
          ctx.translate(particle.x, particle.y);
          ctx.rotate(-particle.angle);
          ctx.scale(1, Math.cos(particle.tilt));
          if (kind === "paper") {
            ctx.fillStyle = particle.color;
            ctx.fillRect(-size * 0.2, -size * 0.4, size * 0.4, size * 0.8);
          } else ctx.drawImage(art, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
      };
      if (reduced.matches) {
        draw(3.2);
        return;
      }
      const animate = (now: number) => {
        const elapsed = now - started;
        if (elapsed >= duration) return;
        draw(elapsed / 1000);
        frame = requestAnimationFrame(animate);
      };
      frame = requestAnimationFrame(animate);
    };
    const size = new ResizeObserver(render);
    size.observe(sky);
    const theme = new MutationObserver(render);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    dark.addEventListener("change", render);
    reduced.addEventListener("change", render);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      gpu?.dispose();
      size.disconnect();
      theme.disconnect();
      dark.removeEventListener("change", render);
      reduced.removeEventListener("change", render);
    };
  }, [scene]);
  return (
    <>
      <canvas
        ref={back}
        className="scene-sky"
        data-scene={scene.kind}
        aria-hidden="true"
      />
      <canvas ref={front} className="scene-near" aria-hidden="true" />
      <div ref={spatial} className="scene-near" aria-hidden="true" />
    </>
  );
}
