import { useState, type ComponentPropsWithoutRef } from "react";
import { call, desktop } from "./bridge";
import { useTranslation } from "./i18n";

// Source links open in their own QuickAskAI preview window.
export function MarkdownLink({
  href,
  children,
  title,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"a"> & { node?: unknown }) {
  const t = useTranslation();
  const [failed, setFailed] = useState(false);
  return (
    <a
      {...props}
      aria-label={props["aria-label"]?.replace(/^引用 /, t("引用") + " ")}
      href={href}
      title={failed ? t("无法打开链接，请重试") : title}
      target="_blank"
      rel="noopener noreferrer"
      onClick={
        desktop
          ? async (event) => {
              event.preventDefault();
              if (!href) return;
              try {
                await call("open_reference_preview", { url: href, title });
                setFailed(false);
              } catch {
                setFailed(true);
              }
            }
          : undefined
      }
    >
      {children}
    </a>
  );
}
