if(process.env.QUICKASK_ALLOW_DEEPSEEK_LIVE!=="1")throw new Error("DeepSeek 在线诊断默认停用；需要主动设置 QUICKASK_ALLOW_DEEPSEEK_LIVE=1。");
import { DeepSeek } from "../engine/deepseek.mjs";
import { join } from "node:path";
const dir =
  process.env.QUICKASK_DATA_DIR ||
  join(process.env.LOCALAPPDATA, "ai.quickask.desktop");
const provider = new DeepSeek(dir, (e) => console.log(e.detail || e.status));
try {
  await provider.login();
  await provider.check();
  console.log(
    "LOGIN_OK: saved profile successfully reopened in the background.",
  );
} finally {
  await provider.close();
}
