import { useEffect, useState, type ReactNode, type RefObject } from "react";

import { eur, parseAmount } from "./format";
import { renderImage, shareImage } from "./snapshot";

export function AmountInput(props: {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  hint?: string;
  /** ±-Knopf, weil die iPhone-Zifferntastatur kein Minus hat */
  negative?: boolean;
}) {
  const [text, setText] = useState(
    props.value === null || props.value === undefined
      ? ""
      : String(props.value),
  );
  const invalid = text.trim() !== "" && parseAmount(text) === null;
  const change = (value: string) => {
    setText(value);
    props.onChange(parseAmount(value));
  };
  return (
    <label className="field">
      <span>{props.label}</span>
      <div className="amount-row">
        <input
          inputMode="decimal"
          enterKeyHint="done"
          value={text}
          aria-invalid={invalid}
          onChange={(e) => change(e.target.value)}
        />
        {props.negative && (
          <button
            type="button"
            className="btn"
            aria-label="Vorzeichen wechseln"
            onClick={() => change(text.trim().startsWith("-") ? text.trim().slice(1) : `-${text.trim()}`)}
          >
            ±
          </button>
        )}
      </div>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

export function SectionHead({
  children,
  extra,
}: {
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="section-head">
      <span>{children}</span>
      {extra}
      <span className="rule" />
    </div>
  );
}

export function PageHead({
  title,
  meta,
  nav,
}: {
  title: string;
  meta?: ReactNode;
  nav?: ReactNode;
}) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {meta && <span className="mono muted">{meta}</span>}
      {nav && <div className="nav">{nav}</div>}
    </div>
  );
}

export function Bar({
  value,
  marker,
  over,
}: {
  value: number;
  marker?: number;
  over?: boolean;
}) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className={`bar ${over ? "over" : ""}`}>
      <div className="fill" style={{ width: `${pct}%` }} />
      {marker !== undefined && (
        <>
          <div
            style={{
              width: `${Math.max(0, Math.min(1, marker)) * 100 - pct}%`,
            }}
          />
          <div className="marker" />
        </>
      )}
    </div>
  );
}

// Als eingebettete Grafik statt Icon-Schrift, damit sie auch im kopierten Bild erscheinen (Bootstrap Icons, MIT).
const INLINE_ICONS: Record<string, string[]> = {
  "bi-stars": [
    "M7.657 6.247c.11-.33.576-.33.686 0l.645 1.937a2.89 2.89 0 0 0 1.829 1.828l1.936.645c.33.11.33.576 0 .686l-1.937.645a2.89 2.89 0 0 0-1.828 1.829l-.645 1.936a.361.361 0 0 1-.686 0l-.645-1.937a2.89 2.89 0 0 0-1.828-1.828l-1.937-.645a.361.361 0 0 1 0-.686l1.937-.645a2.89 2.89 0 0 0 1.828-1.828zM3.794 1.148a.217.217 0 0 1 .412 0l.387 1.162c.173.518.579.924 1.097 1.097l1.162.387a.217.217 0 0 1 0 .412l-1.162.387A1.73 1.73 0 0 0 4.593 5.69l-.387 1.162a.217.217 0 0 1-.412 0L3.407 5.69A1.73 1.73 0 0 0 2.31 4.593l-1.162-.387a.217.217 0 0 1 0-.412l1.162-.387A1.73 1.73 0 0 0 3.407 2.31zM10.863.099a.145.145 0 0 1 .274 0l.258.774c.115.346.386.617.732.732l.774.258a.145.145 0 0 1 0 .274l-.774.258a1.16 1.16 0 0 0-.732.732l-.258.774a.145.145 0 0 1-.274 0l-.258-.774a1.16 1.16 0 0 0-.732-.732L9.1 2.137a.145.145 0 0 1 0-.274l.774-.258c.346-.115.617-.386.732-.732z",
  ],
  "bi-check-circle": [
    "M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14m0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16",
    "m10.97 4.97-.02.022-3.473 4.425-2.093-2.094a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-1.071-1.05",
  ],
  "bi-exclamation-triangle": [
    "M7.938 2.016A.13.13 0 0 1 8.002 2a.13.13 0 0 1 .063.016.15.15 0 0 1 .054.057l6.857 11.667c.036.06.035.124.002.183a.2.2 0 0 1-.054.06.1.1 0 0 1-.066.017H1.146a.1.1 0 0 1-.066-.017.2.2 0 0 1-.054-.06.18.18 0 0 1 .002-.183L7.884 2.073a.15.15 0 0 1 .054-.057m1.044-.45a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767z",
    "M7.002 12a1 1 0 1 1 2 0 1 1 0 0 1-2 0M7.1 5.995a.905.905 0 1 1 1.8 0l-.35 3.507a.552.552 0 0 1-1.1 0z",
  ],
  "bi-play-circle": [
    "M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14m0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16",
    "M6.271 5.055a.5.5 0 0 1 .52.038l3.5 2.5a.5.5 0 0 1 0 .814l-3.5 2.5A.5.5 0 0 1 6 10.5v-5a.5.5 0 0 1 .271-.445",
  ],
  "bi-piggy-bank": [
    "M5 6.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0m1.138-1.496A6.6 6.6 0 0 1 7.964 4.5c.666 0 1.303.097 1.893.273a.5.5 0 0 0 .286-.958A7.6 7.6 0 0 0 7.964 3.5c-.734 0-1.441.103-2.102.292a.5.5 0 1 0 .276.962",
    "!M7.964 1.527c-2.977 0-5.571 1.704-6.32 4.125h-.55A1 1 0 0 0 .11 6.824l.254 1.46a1.5 1.5 0 0 0 1.478 1.243h.263c.3.513.688.978 1.145 1.382l-.729 2.477a.5.5 0 0 0 .48.641h2a.5.5 0 0 0 .471-.332l.482-1.351c.635.173 1.31.267 2.011.267.707 0 1.388-.095 2.028-.272l.543 1.372a.5.5 0 0 0 .465.316h2a.5.5 0 0 0 .478-.645l-.761-2.506C13.81 9.895 14.5 8.559 14.5 7.069q0-.218-.02-.431c.261-.11.508-.266.705-.444.315.306.815.306.815-.417 0 .223-.5.223-.461-.026a1 1 0 0 0 .09-.255.7.7 0 0 0-.202-.645.58.58 0 0 0-.707-.098.74.74 0 0 0-.375.562c-.024.243.082.48.32.654a2 2 0 0 1-.259.153c-.534-2.664-3.284-4.595-6.442-4.595M2.516 6.26c.455-2.066 2.667-3.733 5.448-3.733 3.146 0 5.536 2.114 5.536 4.542 0 1.254-.624 2.41-1.67 3.248a.5.5 0 0 0-.165.535l.66 2.175h-.985l-.59-1.487a.5.5 0 0 0-.629-.288c-.661.23-1.39.359-2.157.359a6.6 6.6 0 0 1-2.157-.359.5.5 0 0 0-.635.304l-.525 1.471h-.979l.633-2.15a.5.5 0 0 0-.17-.534 4.65 4.65 0 0 1-1.284-1.541.5.5 0 0 0-.446-.275h-.56a.5.5 0 0 1-.492-.414l-.254-1.46h.933a.5.5 0 0 0 .488-.393m12.621-.857a.6.6 0 0 1-.098.21l-.044-.025c-.146-.09-.157-.175-.152-.223a.24.24 0 0 1 .117-.173c.049-.027.08-.021.113.012a.2.2 0 0 1 .064.199",
  ],
  "bi-bullseye": [
    "M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14m0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16",
    "M8 13A5 5 0 1 1 8 3a5 5 0 0 1 0 10m0 1A6 6 0 1 0 8 2a6 6 0 0 0 0 12",
    "M8 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6m0 1a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
    "M9.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  ],
  "bi-graph-up-arrow": [
    "!M0 0h1v15h15v1H0zm10 3.5a.5.5 0 0 1 .5-.5h4a.5.5 0 0 1 .5.5v4a.5.5 0 0 1-1 0V4.9l-3.613 4.417a.5.5 0 0 1-.74.037L7.06 6.767l-3.656 5.027a.5.5 0 0 1-.808-.588l4-5.5a.5.5 0 0 1 .758-.06l2.609 2.61L13.445 4H10.5a.5.5 0 0 1-.5-.5",
  ],
  "bi-shield-check": [
    "M5.338 1.59a61 61 0 0 0-2.837.856.48.48 0 0 0-.328.39c-.554 4.157.726 7.19 2.253 9.188a10.7 10.7 0 0 0 2.287 2.233c.346.244.652.42.893.533q.18.085.293.118a1 1 0 0 0 .101.025 1 1 0 0 0 .1-.025q.114-.034.294-.118c.24-.113.547-.29.893-.533a10.7 10.7 0 0 0 2.287-2.233c1.527-1.997 2.807-5.031 2.253-9.188a.48.48 0 0 0-.328-.39c-.651-.213-1.75-.56-2.837-.855C9.552 1.29 8.531 1.067 8 1.067c-.53 0-1.552.223-2.662.524zM5.072.56C6.157.265 7.31 0 8 0s1.843.265 2.928.56c1.11.3 2.229.655 2.887.87a1.54 1.54 0 0 1 1.044 1.262c.596 4.477-.787 7.795-2.465 9.99a11.8 11.8 0 0 1-2.517 2.453 7 7 0 0 1-1.048.625c-.28.132-.581.24-.829.24s-.548-.108-.829-.24a7 7 0 0 1-1.048-.625 11.8 11.8 0 0 1-2.517-2.453C1.928 10.487.545 7.169 1.141 2.692A1.54 1.54 0 0 1 2.185 1.43 63 63 0 0 1 5.072.56",
    "M10.854 5.146a.5.5 0 0 1 0 .708l-3 3a.5.5 0 0 1-.708 0l-1.5-1.5a.5.5 0 1 1 .708-.708L7.5 7.793l2.646-2.647a.5.5 0 0 1 .708 0",
  ],
  "bi-trophy": [
    "M2.5.5A.5.5 0 0 1 3 0h10a.5.5 0 0 1 .5.5q0 .807-.034 1.536a3 3 0 1 1-1.133 5.89c-.79 1.865-1.878 2.777-2.833 3.011v2.173l1.425.356c.194.048.377.135.537.255L13.3 15.1a.5.5 0 0 1-.3.9H3a.5.5 0 0 1-.3-.9l1.838-1.379c.16-.12.343-.207.537-.255L6.5 13.11v-2.173c-.955-.234-2.043-1.146-2.833-3.012a3 3 0 1 1-1.132-5.89A33 33 0 0 1 2.5.5m.099 2.54a2 2 0 0 0 .72 3.935c-.333-1.05-.588-2.346-.72-3.935m10.083 3.935a2 2 0 0 0 .72-3.935c-.133 1.59-.388 2.885-.72 3.935M3.504 1q.01.775.056 1.469c.13 2.028.457 3.546.87 4.667C5.294 9.48 6.484 10 7 10a.5.5 0 0 1 .5.5v2.61a1 1 0 0 1-.757.97l-1.426.356a.5.5 0 0 0-.179.085L4.5 15h7l-.638-.479a.5.5 0 0 0-.18-.085l-1.425-.356a1 1 0 0 1-.757-.97V10.5A.5.5 0 0 1 9 10c.516 0 1.706-.52 2.57-2.864.413-1.12.74-2.64.87-4.667q.045-.694.056-1.469z",
  ],
  "bi-cloud-drizzle": [
    "M4.158 12.025a.5.5 0 0 1 .316.633l-.5 1.5a.5.5 0 0 1-.948-.316l.5-1.5a.5.5 0 0 1 .632-.317m6 0a.5.5 0 0 1 .316.633l-.5 1.5a.5.5 0 0 1-.948-.316l.5-1.5a.5.5 0 0 1 .632-.317m-3.5 1.5a.5.5 0 0 1 .316.633l-.5 1.5a.5.5 0 0 1-.948-.316l.5-1.5a.5.5 0 0 1 .632-.317m6 0a.5.5 0 0 1 .316.633l-.5 1.5a.5.5 0 1 1-.948-.316l.5-1.5a.5.5 0 0 1 .632-.317m.747-8.498a5.001 5.001 0 0 0-9.499-1.004A3.5 3.5 0 1 0 3.5 11H13a3 3 0 0 0 .405-5.973M8.5 2a4 4 0 0 1 3.976 3.555.5.5 0 0 0 .5.445H13a2 2 0 0 1 0 4H3.5a2.5 2.5 0 1 1 .605-4.926.5.5 0 0 0 .596-.329A4 4 0 0 1 8.5 2",
  ],
  "bi-basket": [
    "M5.757 1.071a.5.5 0 0 1 .172.686L3.383 6h9.234L10.07 1.757a.5.5 0 1 1 .858-.514L13.783 6H15a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1v4.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 1 13.5V9a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h1.217L5.07 1.243a.5.5 0 0 1 .686-.172zM2 9v4.5A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5V9zM1 7v1h14V7zm3 3a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-1 0v-3A.5.5 0 0 1 4 10m2 0a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-1 0v-3A.5.5 0 0 1 6 10m2 0a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-1 0v-3A.5.5 0 0 1 8 10m2 0a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-1 0v-3a.5.5 0 0 1 .5-.5m2 0a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-1 0v-3a.5.5 0 0 1 .5-.5",
  ],
  "bi-arrow-up-right": [
    "!M14 2.5a.5.5 0 0 0-.5-.5h-6a.5.5 0 0 0 0 1h4.793L2.146 13.146a.5.5 0 0 0 .708.708L13 3.707V8.5a.5.5 0 0 0 1 0z",
  ],
  "bi-arrow-down-right": [
    "!M14 13.5a.5.5 0 0 1-.5.5h-6a.5.5 0 0 1 0-1h4.793L2.146 2.854a.5.5 0 1 1 .708-.708L13 12.293V7.5a.5.5 0 0 1 1 0z",
  ],
};

/** Icon als eingebettete Grafik; Pfade mit "!" nutzen fill-rule evenodd. */
export function InlineIcon({
  icon,
  size = 14,
  className,
}: {
  icon: string;
  size?: number;
  className?: string;
}) {
  const paths = INLINE_ICONS[icon];
  if (!paths) return <i className={`bi ${icon} ${className ?? ""}`} />;
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      {paths.map((d) =>
        d.startsWith("!") ? (
          <path key={d} fillRule="evenodd" d={d.slice(1)} />
        ) : (
          <path key={d} d={d} />
        ),
      )}
    </svg>
  );
}

export function Banner({
  icon,
  warn,
  children,
}: {
  icon: string;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`banner ${warn ? "warn" : ""}`}>
      {INLINE_ICONS[icon] ? (
        <InlineIcon icon={icon} className="banner-icon" />
      ) : (
        <i className={`bi ${icon}`} />
      )}
      <span>{children}</span>
    </div>
  );
}

export function Dot(props: { ok: boolean }) {
  return (
    <span
      className={`dot ${props.ok ? "ok" : "bad"}`}
      aria-label={props.ok ? "im Plan" : "drüber"}
    />
  );
}

export function Money(props: {
  value: number | null | undefined;
  round?: boolean;
  tone?: boolean;
}) {
  const v = props.value ?? 0;
  const cls = props.tone ? (v < 0 ? "neg" : v > 0 ? "pos" : "") : "";
  return (
    <span className={`money ${cls}`}>{eur(props.value, props.round)}</span>
  );
}

export function useAsync() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/**
 * Teilen-Knopf: rendert den Bereich vorab als Bild und öffnet beim Tippen das Teilen-Menü (Telegram usw.).
 * version ändert sich, wenn sich der Inhalt ändert; dann wird neu gerendert.
 */
export function ShareImageButton({
  target,
  filename,
  version,
}: {
  target: RefObject<HTMLElement | null>;
  filename: string;
  version: string;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<
    "idle" | "shared" | "copied" | "downloaded" | "error"
  >("idle");

  useEffect(() => {
    setFile(null);
    const timer = setTimeout(() => {
      if (target.current)
        renderImage(target.current, filename).then(setFile, () =>
          setState("error"),
        );
    }, 300);
    return () => clearTimeout(timer);
  }, [target, filename, version]);

  const label =
    file === null
      ? "Bild wird erstellt …"
      : {
          idle: "Teilen",
          shared: "Geteilt",
          copied: "Kopiert",
          downloaded: "Gespeichert",
          error: "Fehlgeschlagen",
        }[state];
  return (
    <button
      type="button"
      className="btn share"
      disabled={file === null}
      onClick={() => {
        if (!file) return;
        // Direkt im Klick, ohne vorheriges await: sonst blockiert Safari das Teilen-Menü.
        shareImage(file)
          .then((result) => setState(result === "cancelled" ? "idle" : result))
          .catch(() => setState("error"))
          .finally(() => setTimeout(() => setState("idle"), 2500));
      }}
    >
      <i className="bi bi-box-arrow-up" /> {label}
    </button>
  );
}
