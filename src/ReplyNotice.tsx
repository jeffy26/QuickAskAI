import { useEffect } from "react";
import { X } from "lucide-react";
import { call, desktop } from "./bridge";
import { useTranslation } from "./i18n";
import { ProviderLogo } from "./ProviderLogo";
import { providerNames, type Provider } from "./types";
import "./replyNotice.css";

export function ReplyNotice({ provider }: { provider: Provider }) {
  const t = useTranslation();
  const action = (action: string) =>
    call("notice_action", { action }).catch(() => {});
  useEffect(() => {
    // The native popup starts hidden, so its first animation frame may be suspended.
    if (desktop) void action("ready");
    const timeout = window.setTimeout(() => action("dismiss"), 6200);
    return () => clearTimeout(timeout);
  }, []);
  return (
    <aside className="reply-notice">
      <button className="reply-open" onClick={() => action("open")}>
        <span className="reply-provider">
          <ProviderLogo provider={provider} size={26} />
        </span>
        <span className="reply-copy">
          <span>
            QuickAsk<strong>AI</strong>
            <small>{t(providerNames[provider])}</small>
          </span>
          <span>{t("回复已完成")}</span>
        </span>
      </button>
      <button
        className="reply-close"
        aria-label={t("关闭提示")}
        onClick={() => action("dismiss")}
      >
        <X size={16} />
      </button>
    </aside>
  );
}
