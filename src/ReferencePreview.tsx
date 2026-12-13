import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { call } from "./bridge";
import { useTranslation } from "./i18n";

export function ReferencePreview({
  host,
  title,
}: {
  host: string;
  title: string;
}) {
  const t = useTranslation();
  const [error, setError] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add("reference-window");
    return () => document.documentElement.classList.remove("reference-window");
  }, []);
  return (
    <header className="reference-header">
      <div className="reference-heading">
        <strong title={title}>{title}</strong>
        {title !== host && <small>{host}</small>}
      </div>
      {error && <small role="status">{t("关闭失败，请重试")}</small>}
      <button
        className="icon-button reference-close"
        autoFocus
        aria-label={t("关闭引用预览")}
        title={t("关闭引用预览")}
        onClick={() =>
          call("close_reference_preview").catch(() => setError(true))
        }
      >
        <X size={17} />
      </button>
    </header>
  );
}
