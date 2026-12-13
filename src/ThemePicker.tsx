import {
  Check,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudRainWind,
  CloudSun,
  Flower2,
  Monitor,
  Moon,
  PartyPopper,
  Snowflake,
  Sun,
  TreePine,
  Wind,
} from "lucide-react";
import { sceneNames, type Settings } from "./types";
import { translate } from "./i18n";
import { skies } from "./scenePainter";
import type { Scene } from "./sceneIntent";

const icons = {
  sunny: Sun,
  night: CloudMoon,
  cloudy: CloudSun,
  overcast: Cloud,
  fog: CloudFog,
  wind: Wind,
  rain: CloudRain,
  downpour: CloudRainWind,
  storm: CloudLightning,
  snow: Snowflake,
  christmas: TreePine,
  "new-year": PartyPopper,
  "spring-festival": Flower2,
};
const shades = { system: Monitor, light: Sun, dark: Moon };

export function ThemePicker({
  value,
  onChange,
}: {
  value: Settings;
  onChange: (settings: Settings) => void;
}) {
  const t = (key: string) => translate(value.language, key);
  return (
    <>
      <h3>{t("静态")}</h3>
      <div className="shade-picker">
        {(Object.keys(shades) as Settings["theme"][]).map((shade) => {
          const Icon = shades[shade];
          const name = { system: "跟随系统", light: "浅色", dark: "深色" }[
            shade
          ];
          return (
            <button
              key={shade}
              type="button"
              aria-pressed={
                value.background === "static" && value.theme === shade
              }
              onClick={() =>
                onChange({ ...value, theme: shade, background: "static" })
              }
            >
              <Icon size={15} />
              {t(name)}
            </button>
          );
        })}
      </div>
      <h3>{t("动态")}</h3>
      <div className="theme-grid">
        {(Object.keys(sceneNames) as Scene["kind"][]).map((kind) => {
          const Icon = icons[kind];
          const selected = value.background === kind;
          const colors = skies[kind];
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange({ ...value, background: kind })}
            >
              <span
                className="theme-sample"
                style={{
                  background:
                    "linear-gradient(125deg," +
                    colors[3] +
                    "," +
                    colors[0] +
                    ")",
                }}
              >
                <Icon size={19} />
                {selected && <Check className="theme-check" size={13} />}
              </span>
              <span>{t(sceneNames[kind])}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
