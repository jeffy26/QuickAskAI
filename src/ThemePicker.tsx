import { Check, Monitor, Moon, Sun, Upload, X } from "lucide-react";
import { motionThemes, wallpapers, type Settings } from "./types";
import { translate } from "./i18n";
import { AmbientCanvas, pictures, type useWallpaper } from "./Background";
import { useRef } from "react";
const shades = { system: Monitor, light: Sun, dark: Moon };

export function ThemePicker({
  value,
  onChange,
  wallpaper,
  onError,
}: {
  value: Settings;
  onChange: (patch: Partial<Settings>) => void;
  wallpaper: ReturnType<typeof useWallpaper>;
  onError: (message: string) => void;
}) {
  const t = (key: string) => translate(value.language, key);
  const input = useRef<HTMLInputElement>(null);
  async function upload(file: File | null) {
    try {
      await wallpaper.update(file);
      if (file) onChange({ background: "custom" });
      else if (value.background === "custom")
        onChange({ background: "static" });
    } catch (error) {
      onError(
        error instanceof Error && error.name === "Error"
          ? error.message
          : "无法读取背景图片",
      );
    }
  }
  function tile(
    kind: Settings["background"],
    name: string,
    preview: React.ReactNode,
  ) {
    const active = value.background === kind;
    return (
      <button
        key={kind}
        type="button"
        data-choice={kind}
        disabled={wallpaper.busy}
        aria-pressed={active}
        onClick={() => onChange({ background: kind })}
      >
        <span className="theme-sample">
          {preview}
          {active && <Check size={15} className="theme-check" />}
        </span>
        <span>{t(name)}</span>
      </button>
    );
  }
  return (
    <>
      <h3>{t("静态")}</h3>
      <div className="shade-picker">
        {(Object.keys(shades) as Settings["theme"][]).map((shade) => {
          const Icon = shades[shade];
          return (
            <button
              type="button"
              key={shade}
              disabled={wallpaper.busy}
              aria-pressed={
                value.background === "static" && value.theme === shade
              }
              onClick={() => onChange({ theme: shade, background: "static" })}
            >
              <Icon size={14} />
              {t({ system: "跟随系统", light: "浅色", dark: "深色" }[shade])}
            </button>
          );
        })}
      </div>
      <div className="theme-grid stills">
        {(Object.keys(wallpapers) as (keyof typeof wallpapers)[]).map((key) =>
          tile(key, wallpapers[key], <img alt="" src={pictures[key]} />),
        )}
        {wallpaper.url ? (
          tile("custom", "我的图片", <img alt="" src={wallpaper.url} />)
        ) : (
          <button
            type="button"
            disabled={wallpaper.busy}
            className="upload-theme"
            onClick={() => input.current?.click()}
          >
            <span className="theme-sample">
              <Upload size={17} />
            </span>
            {t("上传图片")}
          </button>
        )}
      </div>
      <input
        ref={input}
        hidden
        type="file"
        aria-label={t("选择背景图片")}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void upload(file);
        }}
      />
      {wallpaper.url && (
        <div className="wallpaper-tools">
          <button
            type="button"
            disabled={wallpaper.busy}
            onClick={() => input.current?.click()}
          >
            <Upload size={12} />
            {t("更换图片")}
          </button>
          <button
            type="button"
            disabled={wallpaper.busy}
            onClick={() => upload(null)}
          >
            <X size={12} />
            {t("移除背景")}
          </button>
        </div>
      )}
      <h3>{t("动态")}</h3>
      <div className="theme-grid ambient">
        {(Object.keys(motionThemes) as (keyof typeof motionThemes)[]).map(
          (key) =>
            tile(key, motionThemes[key], <AmbientCanvas kind={key} preview />),
        )}
      </div>
    </>
  );
}
