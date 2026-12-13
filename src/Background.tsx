import { useEffect, useRef, useState } from "react";
import { motionThemes, type Settings } from "./types";
import ridge from "./assets/wallpapers/ridge.webp";
import tide from "./assets/wallpapers/tide.webp";
import silk from "./assets/wallpapers/silk.webp";
import { paintAmbient } from "./ambient";
import "./background.css";

export const pictures = { ridge, tide, silk };
type Motion = keyof typeof motionThemes;

// Keep the wallpaper out of chat attachments and engine settings. One local
// blob is enough, including when the user temporarily selects another theme.
function wallpaperStore(value?: Blob | null) {
  return new Promise<Blob | undefined>((resolve, reject) => {
    const open = indexedDB.open("quickask-wallpaper", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("backgrounds");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        "backgrounds",
        value === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("backgrounds");
      const request =
        value === undefined
          ? store.get("custom")
          : value === null
            ? store.delete("custom")
            : store.put(value, "custom");
      tx.oncomplete = () => {
        db.close();
        resolve(value === undefined ? request.result : (value ?? undefined));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

export function useWallpaper() {
  const [image, setImage] = useState<Blob>();
  const [url, setUrl] = useState<string>();
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    wallpaperStore()
      .then((blob) => {
        if (active) setImage(blob);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const next = image && URL.createObjectURL(image);
    setUrl(next);
    return () => {
      if (next) URL.revokeObjectURL(next);
    };
  }, [image]);
  async function update(file: File | null) {
    setBusy(true);
    try {
      if (!file) {
        await wallpaperStore(null);
        setImage(undefined);
        return;
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw Error("支持 PNG/JPEG/WebP 图片");
      if (file.size > 10 * 1024 * 1024) throw Error("单张图片不能超过 10 MiB");
      const image = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      try {
        const scale = Math.min(1, 2048 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas
          .getContext("2d")!
          .drawImage(image, 0, 0, canvas.width, canvas.height);
      } finally {
        image.close();
      }
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(Error("无法读取背景图片"))),
          "image/webp",
          0.9,
        ),
      );
      await wallpaperStore(blob);
      setImage(blob);
    } finally {
      setBusy(false);
    }
  }
  return { url, busy, update };
}

export function AmbientCanvas({
  kind,
  preview = false,
}: {
  kind: Motion;
  preview?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    if (preview) {
      canvas.width = 284;
      canvas.height = 108;
      paintAmbient(ctx, kind, 3);
      return;
    }
    let frame = 0,
      last = -100;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const resize = new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio, 1.5);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      last = -100;
    });
    resize.observe(canvas);
    function tick(now: number) {
      if (document.hidden) return;
      if (now - last >= 50) {
        paintAmbient(ctx, kind, (now / 1000) * (media.matches ? 0.55 : 1));
        last = now;
      }
      frame = requestAnimationFrame(tick);
    }
    const visible = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) frame = requestAnimationFrame(tick);
    };
    document.addEventListener("visibilitychange", visible);
    visible();
    return () => {
      resize.disconnect();
      document.removeEventListener("visibilitychange", visible);
      cancelAnimationFrame(frame);
    };
  }, [kind, preview]);
  return <canvas aria-hidden="true" ref={ref} data-ambient={kind} />;
}

export function Background({
  background,
  custom,
}: {
  background: Settings["background"];
  custom?: string;
}) {
  if (background === "static") return null;
  const source =
    background === "custom"
      ? custom
      : pictures[background as keyof typeof pictures];
  return (
    <div
      className="daily-background"
      key={background}
      data-wallpaper={background}
      aria-hidden="true"
    >
      {source ? (
        <img alt="" src={source} />
      ) : (
        background !== "custom" && <AmbientCanvas kind={background as Motion} />
      )}
    </div>
  );
}
