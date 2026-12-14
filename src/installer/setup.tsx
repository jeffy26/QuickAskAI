import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDown,
  Folder,
  ShieldCheck,
  Minus,
  X,
  Check,
  ArrowRight,
} from "lucide-react";
import { version } from "../../package.json";
import { words, language } from "./strings";
import "./setup.css";

type Plan = {
  previous: string | null;
  destination: string;
  portable: boolean;
  locale: string;
};

function Wave() {
  return (
    <div className="art" aria-hidden="true">
      <svg className="ribbons" viewBox="0 0 540 140" preserveAspectRatio="none">
        <defs>
          {["#6d9fff", "#7b6eff", "#5caaff"].map((c, i) => (
            <linearGradient id={"tint" + i} key={c} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor={c} stopOpacity=".15" />
              <stop offset=".55" stopColor={c} stopOpacity=".04" />
              <stop offset="1" stopColor={c} stopOpacity=".015" />
            </linearGradient>
          ))}
        </defs>
        {[
          [
            "M-12 33 C78 2 126 92 237 75 S388 14 555 91",
            "L555 106 C386 26 326 114 211 78 S55 96 -12 74 Z",
          ],
          [
            "M-12 41 C85 49 125 121 234 90 S455 38 555 75",
            "L555 95 C446 45 361 134 242 83 S94 17 -12 96 Z",
          ],
          [
            "M-12 99 C112 99 153 13 259 64 S441 97 555 29",
            "L555 74 C428 120 349 101 261 72 S88 123 -12 106 Z",
          ],
        ].map(([top, bottom], i) => (
          <g key={top}>
            <path d={top + bottom} fill={"url(#tint" + i + ")"} />
            <path
              d={top}
              fill="none"
              stroke={["#85b5ff", "#a6a0ff", "#81b7ff"][i]}
              strokeWidth=".7"
              opacity=".34"
            />
          </g>
        ))}
      </svg>
      <div className="logo">
        <svg viewBox="0 0 100 100" fill="none" stroke="white" strokeWidth="6.4">
          <circle cx="48" cy="48" r="27" />
          <path d="M63 63L80 80" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}

function Setup() {
  const [plan, setPlan] = useState<Plan>();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"idle" | "installing" | "done">("idle");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const lang = language(plan?.locale || navigator.language);
  const t = words[lang];
  const waiting = phase === "installing";
  const done = phase === "done";
  const upgrade = !!plan?.previous;
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    invoke<Plan>("setup_plan")
      .then(setPlan)
      .catch(() => setError("failed"));
  }, []);
  const close = () => {
    if (!waiting && !picking) void invoke("setup_close");
  };
  async function pick() {
    setPicking(true);
    try {
      const destination = await invoke<string | null>("setup_pick");
      if (destination && plan) {
        setPlan({ ...plan, destination });
        setError("");
      }
    } catch {
      setError("failed");
    } finally {
      setPicking(false);
    }
  }
  async function run(portable = false) {
    setError("");
    if (done || portable) {
      try {
        await invoke("setup_launch", { portable });
      } catch {
        setError("launch");
      }
      return;
    }
    setOpen(false);
    setPhase("installing");
    try {
      await invoke("setup_install");
      setPhase("done");
    } catch (e) {
      setPhase("idle");
      setError(String(e));
    }
  }
  return (
    <main
      className={open || error ? "compact" : ""}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div
        className="chrome"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && e.button === 0)
            void invoke("setup_drag");
        }}
      >
        <button aria-label={t.min} onClick={() => invoke("setup_minimize")}>
          <Minus />
        </button>
        <button
          aria-label={t.close}
          disabled={waiting || picking}
          onClick={close}
        >
          <X />
        </button>
      </div>
      <Wave />
      <h1>
        {done
          ? upgrade
            ? t.updated
            : t.installed
          : upgrade
            ? t.update
            : t.install}
      </h1>
      <div className="version">
        {upgrade && !done && plan?.previous !== version ? (
          <>
            {plan?.previous}
            <ArrowRight />
            {version}
          </>
        ) : (
          <>
            {t.version} {version}
          </>
        )}
      </div>
      <div className="actions">
        {error && (
          <div role="alert">
            {
              t[
                error === "backup" ||
                error === "running" ||
                error === "launch" ||
                error === "occupied"
                  ? error
                  : "failed"
              ]
            }
          </div>
        )}
        <button
          className="primary"
          disabled={!plan || waiting || picking}
          onClick={() => run()}
        >
          {done && <Check />}
          {done
            ? t.start
            : waiting
              ? upgrade
                ? t.updating
                : t.installing
              : upgrade
                ? t.upgrade
                : t.now}
        </button>
        <div className="secondary">
          {done ? (
            <button onClick={close}>{t.close}</button>
          ) : upgrade ? (
            <span className="keep">
              <ShieldCheck />
              {t.keep}
            </span>
          ) : (
            <button
              disabled={waiting || picking}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <Folder />
              {t.custom}
              <ChevronDown className={open ? "up" : ""} />
            </button>
          )}
          {!done && plan?.portable && (
            <button
              disabled={waiting || picking}
              className="portable"
              onClick={() => run(true)}
            >
              {t.portable}
            </button>
          )}
        </div>
        {open && plan && (
          <button className="path" onClick={pick} disabled={picking}>
            <span title={plan.destination}>{plan.destination}</span>
            <b>{t.change}</b>
          </button>
        )}
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Setup />);
