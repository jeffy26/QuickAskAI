import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ReferencePreview } from "./ReferencePreview";
import { ReplyNotice } from "./ReplyNotice";
import { providers, type Provider } from "./types";
import "katex/dist/katex.min.css";
import "./style.css";
import {
  LanguageContext,
  browserLanguage,
  languages,
  type Language,
} from "./i18n";
const params = new URLSearchParams(window.location.search);
const host = params.get("previewHost");
const notice = params.get("replyNotice") as Provider;
if (providers.includes(notice))
  document.documentElement.dataset.theme = params.get("theme") || "system";
const locale = params.get("lang") as Language;
const language = Object.hasOwn(languages, locale) ? locale : browserLanguage;
document.documentElement.lang = language;
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {providers.includes(notice) ? (
      <LanguageContext.Provider value={language}>
        <ReplyNotice provider={notice} />
      </LanguageContext.Provider>
    ) : host ? (
      <LanguageContext.Provider value={language}>
        <ReferencePreview
          host={host}
          title={params.get("previewTitle") || host}
        />
      </LanguageContext.Provider>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
