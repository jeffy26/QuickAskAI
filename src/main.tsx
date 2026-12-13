import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ReferencePreview } from "./ReferencePreview";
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
const locale = params.get("lang") as Language;
const language = Object.hasOwn(languages, locale) ? locale : browserLanguage;
document.documentElement.lang = language;
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {host ? (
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
