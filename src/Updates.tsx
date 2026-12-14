import { useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { version } from "../package.json";
import { call, desktop } from "./bridge";
import { useTranslation } from "./i18n";
import { LoadingIndicator } from "./LoadingIndicator";

type Release = { version: string; notes?: string };
const errors: Record<string, string> = {
  backup: "数据库备份失败，已停止安装。",
  cli: "请先登录 GitHub CLI，并确认有权访问该仓库且已有正式版本。",
  busy: "请等待当前任务完成后再更新。",
  network: "未能获取公开版本，请检查网络。私有仓库请使用 GitHub CLI。",
  manifest: "更新清单无效或与当前平台不匹配。",
  platform: "请使用正式安装包进行更新。",
  download: "下载或签名验证失败，已取消安装。",
  install: "安装失败，请从 GitHub 下载新版本。",
};

export function Updates({ busy }: { busy: boolean }) {
  const t = useTranslation();
  const [release, setRelease] = useState<Release | null>(null);
  const [message, setMessage] = useState("");
  const [phase, setPhase] = useState<"checking" | "installing" | null>(null);
  async function run(action: "public" | "private" | "install") {
    const install = action === "install" && release;
    setPhase(install ? "installing" : "checking");
    setMessage("");
    setRelease(null);
    try {
      if (install) {
        await call("install_update", { version: install.version });
      } else {
        const next = await call<Release | null>("check_update", {
          private: action === "private",
        });
        setRelease(next);
        if (!next) setMessage("已是最新版本");
      }
    } catch (error) {
      setMessage(
        errors[String(error)] ?? (install ? errors.install : errors.network),
      );
    } finally {
      setPhase(null);
    }
  }
  return (
    <section className="updates">
      <div className="setting-row">
        <strong>
          QuickAskAI <span>v{version}</span>
        </strong>
        <button disabled={!desktop || !!phase} onClick={() => run("public")}>
          {phase ? <LoadingIndicator size={12} /> : <RefreshCw size={12} />}
          {t(
            phase === "checking"
              ? "正在检查更新"
              : phase === "installing"
                ? "正在下载并验证签名"
                : "检查更新",
          )}
        </button>
      </div>
      <div role="status">
        {message && <p>{t(message)}</p>}
        {release && (
          <>
            <h3>
              {t("发现新版本")} · v{release.version}
            </h3>
            {release.notes && <p>{release.notes}</p>}
            {busy ? (
              <p>{t(errors.busy)}</p>
            ) : (
              <button onClick={() => run("install")}>
                <Download size={13} />
                {t("安装并重启")}
              </button>
            )}
          </>
        )}
      </div>
      <div className="update-links">
        <button disabled={!desktop || !!phase} onClick={() => run("private")}>
          {t("通过 GitHub CLI 检查私有版本")}
        </button>
        <button
          disabled={!desktop}
          onClick={() =>
            call("open_external_url", {
              url: "https://github.com/jeffy26/QuickAskAI/releases",
            }).catch(() => setMessage(errors.network))
          }
        >
          GitHub Releases <ExternalLink size={11} />
        </button>
      </div>
    </section>
  );
}
