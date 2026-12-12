import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ReferencePreview } from "./ReferencePreview";
import "katex/dist/katex.min.css";
import "./style.css";
const params = new URLSearchParams(window.location.search);
const host = params.get("previewHost");
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {host ? (
      <ReferencePreview
        host={host}
        title={params.get("previewTitle") || host}
      />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
