import { createContext, useContext } from "react";
import messages from "./locales.json";

export const languages = {
  zh: "简体中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  ru: "Русский",
  fr: "Français",
  es: "Español",
};
export type Language = keyof typeof languages;
export function firstLanguage(locale: string): Language {
  return /^zh(?:[-_]|$)/i.test(locale) ? "zh" : "en";
}
export const browserLanguage = firstLanguage(
  globalThis.navigator?.language || "en",
);
export const LanguageContext = createContext<Language>(browserLanguage);
export function translate(language: Language, key: string) {
  if (language === "zh") return key;
  return messages[key as keyof typeof messages]?.[language] ?? key;
}
export function useTranslation() {
  const language = useContext(LanguageContext);
  return (key: string) => translate(language, key);
}

// Provider adapters keep the original diagnostics for troubleshooting. Translate
// common status messages at display time, including those in saved chats.
export function localDetail(text: string, language: Language) {
  if (language === "zh" || !text) return text;
  const direct = translate(language, text);
  if (direct !== text) return direct;
  const categories: [RegExp, string][] = [
    [/Chrome/, "请先下载并安装 Google Chrome，再重试。"],
    [/快捷键不可用/, "快捷键不可用，请换一个组合键。"],
    [/登录窗口已关闭/, "登录窗口已关闭。"],
    [/限制访问|禁言|访问限制|频繁|暂停请求/, "请检查官网的访问限制。"],
    [
      /尚未登录|登录已失效|完成登录|请.*登录|人工验证|安全验证/,
      "请先登录或完成验证。",
    ],
    [/图片.*上传|附件已变化/, "图片上传失败，请重试。"],
    [/未发送|未能完成发送/, "官网发送入口未就绪，先前这次发送未能完成。"],
    [/已停止|已取消/, "已停止生成"],
    [/核对官网|官网核对|未自动重发/, "请到官网核对发送状态。"],
    [/后台.*退出/, "后台退出"],
    [/无法打开.*登录页面|无法连接|后台操作超时/, "官网暂时无法连接，请重试。"],
  ];
  const match = categories.find(([pattern]) => pattern.test(text));
  return match ? translate(language, match[1]) : text;
}
