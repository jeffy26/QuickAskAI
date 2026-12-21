import { useEffect, useRef, useState } from "react";
import { call, desktop } from "./bridge";
import { shortcutFromKeyboard, shortcutLabel } from "./state";
import { useTranslation } from "./i18n";

export function ShortcutRecorder({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslation();
  const [recording, setRecording] = useState(false);
  const [modifiers, setModifiers] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!desktop) return;
    call("set_hotkey_recording", { recording }).catch(() => {});
    return () => {
      call("set_hotkey_recording", { recording: false }).catch(() => {});
    };
  }, [recording]);
  return (
    <div className="shortcut-recorder">
      <input
        ref={input}
        aria-label={label}
        readOnly
        value={
          recording
            ? shortcutLabel(modifiers) + t("按下组合键…")
            : shortcutLabel(value)
        }
        className={recording ? "recording" : ""}
        onFocus={() => {
          setModifiers("");
          setRecording(true);
        }}
        onBlur={() => setRecording(false)}
        onKeyDown={(e) => {
          if (e.key === "Tab") return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") {
            input.current?.blur();
            return;
          }
          if (e.nativeEvent.isComposing || e.repeat) return;
          const next = shortcutFromKeyboard(e.nativeEvent);
          if (next) {
            onChange(next);
            input.current?.blur();
          } else
            setModifiers(
              [
                e.ctrlKey && "Ctrl",
                e.altKey && "Alt",
                e.shiftKey && "Shift",
                e.metaKey && "Super",
              ]
                .filter(Boolean)
                .join("+") +
                (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey ? "+" : ""),
            );
        }}
        onKeyUp={(e) => {
          if (recording)
            setModifiers(
              [
                e.ctrlKey && "Ctrl",
                e.altKey && "Alt",
                e.shiftKey && "Shift",
                e.metaKey && "Super",
              ]
                .filter(Boolean)
                .join("+") +
                (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey ? "+" : ""),
            );
        }}
      />
      <small>
        {recording ? t("按 Esc 取消录制") : t("点击后直接按组合键")}
      </small>
    </div>
  );
}
