import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Message, Settings } from "./types";
import { matchScene, sceneIntent, type Scene } from "./sceneIntent";
import { paintScene } from "./scenePainter";
import { particleArt, particleKind, particleMotion } from "./sceneParticles";
import type { createParticleRenderer } from "./scene3d";
import "./scene.css";

const exitMs = 480;
type Playing = Scene & { requestId: string };

export function useReplyScene(
  latest: Message | undefined,
  background: Settings["background"],
) {
  const themeScene = useMemo(
    () =>
      background === "static"
        ? null
        : { kind: background, strength: 1, requestId: "theme-" + background },
    [background],
  );
  const pending = useRef<{
    requestId: string;
    intent: ReturnType<typeof sceneIntent>;
  } | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const pauseScene = useCallback(() => setHidden(true), []);
  const resumeScene = useCallback(() => setHidden(false), []);
  const clearScene = useCallback(() => {
    pending.current = null;
    setPlaying(null);
    setLeaving(false);
  }, []);

  const beginTurn = (requestId: string, question: string) => {
    const intent = themeScene ? null : sceneIntent(question);
    pending.current = intent ? { requestId, intent } : null;
  };
  useEffect(() => {
    if (themeScene) clearScene();
  }, [themeScene, clearScene]);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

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
    if (!turn || turn.requestId !== requestId || hidden) return;
    const complete = status === "complete";
    const scene = matchScene(turn.intent, content, complete);
    if (scene || complete) pending.current = null;
    if (scene) {
      setLeaving(false);
      setPlaying({ ...scene, requestId });
    }
  }, [
    latest?.requestId,
    latest?.content,
    latest?.status,
    playing,
    hidden,
    clearScene,
  ]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setPlaying(null);
      setLeaving(false);
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  return {
    playing: hidden ? null : (themeScene ?? playing),
    leaving,
    dismissScene: () => setLeaving(true),
    beginTurn,
    clearScene,
    pauseScene,
    resumeScene,
  };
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
    const host = spatial.current!;
    const kind = particleKind(scene.kind);
    const art = kind && particleArt(kind);
    const motion = kind && particleMotion(kind, scene.strength);
    let gpu: ReturnType<typeof createParticleRenderer>;
    let disposed = false;
    if (art && motion) {
      import("./scene3d")
        .then(({ createParticleRenderer }) => {
          if (!disposed)
            gpu = createParticleRenderer(host, art, motion.particles);
        })
        .catch(() => {
          // The 2D renderer continues on devices without a working WebGL context.
        });
    }
    let frame = 0;
    let seconds = 0;
    let lastFrame = 0;
    const render = () => {
      cancelAnimationFrame(frame);
      const theme = document.documentElement.dataset.theme;
      const background = paintScene(
        sky,
        near,
        scene,
        theme === "dark" || (theme === "system" && dark.matches),
        reduced.matches,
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
      // Keep time continuous across resizing and cap the cost of long-running scenes.
      const interval = 1000 / (reduced.matches ? 24 : 30);
      const animate = (now: number) => {
        const elapsed = now - lastFrame;
        if (!lastFrame || elapsed >= interval - 1) {
          if (lastFrame)
            seconds +=
              (Math.min(elapsed, 100) / 1000) * (reduced.matches ? 0.58 : 1);
          lastFrame = now;
          draw(seconds);
          if (!sky.hasAttribute("data-ready"))
            sky.setAttribute("data-ready", "");
        }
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
