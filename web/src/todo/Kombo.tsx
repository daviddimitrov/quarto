import { useEffect, useState } from "react";

import { reducedMotion } from "../motion";
import { funken, welle } from "./funken";
import type { Kombo } from "./kombo";
import "./kombo.css";

/** Farben je Stufe, von kühl bis heiß. Ab Stufe 6 bleibt Gold. */
const STUFEN = [["#5B8CFF", "#7B6CF6"], ["#5B8CFF", "#B37BFF"], ["#B37BFF", "#EC4FA8"], ["#EC4FA8", "#FF7A45"], ["#FF7A45", "#FFD36B"], ["#FF9A3D", "#FFD36B"]];
export const farben = (stufe: number) => STUFEN[Math.min(stufe, STUFEN.length) - 1];

/** Countdown ohne Zahl: Der Blitz im Kopf entlädt sich von oben nach unten. */
export function KomboBlitz({ kombo }: { kombo: Kombo }) {
  // Nach der Uhr gerechnet, damit er auch nach einer Pause im Hintergrund stimmt
  const [jetzt, setJetzt] = useState(() => Date.now());
  useEffect(() => {
    setJetzt(Date.now());
    const timer = setInterval(() => setJetzt(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [kombo]);
  const rest = Math.min(1, (kombo.ende - jetzt) / (kombo.ende - kombo.start));
  if (!(rest > 0)) return null;
  const [, farbe] = farben(kombo.stufe);
  const stufe = Math.min(kombo.stufe, 7);
  return (
    <span className={`kombo-blitz${rest < 0.15 ? " knapp" : ""}`} role="img" aria-label="Kombo läuft" style={{ color: farbe, fontSize: 28 + stufe * 1.6, filter: `drop-shadow(0 0 ${3 + stufe * 2}px ${farbe})` }}>
      <i className="bi bi-lightning-charge-fill" />
      <i className="bi bi-lightning-charge-fill voll" style={{ clipPath: `inset(${(1 - rest) * 100}% 0 0 0)` }} />
    </span>
  );
}

type Punkt = [number, number];

/** Gezackte Linie: Die Mitte jedes Stücks wird immer feiner zur Seite geschoben. */
function zacken(von: Punkt, bis: Punkt, rau: number): Punkt[] {
  let punkte = [von, bis];
  for (let d = rau; d > 2; d /= 2) {
    punkte = punkte.flatMap((p, i) => {
      if (!i) return [p];
      const [a, b] = punkte[i - 1];
      const [dx, dy] = [p[0] - a, p[1] - b];
      const seite = ((Math.random() - 0.5) * d * 2) / (Math.hypot(dx, dy) || 1);
      return [[a + dx / 2 - dy * seite, b + dy / 2 + dx * seite] as Punkt, p];
    });
  }
  return punkte;
}

function strich(cx: CanvasRenderingContext2D, punkte: Punkt[], breite: number, farbe: string, leuchten = 1) {
  cx.lineJoin = "round";
  cx.shadowColor = farbe;
  for (const [faktor, ton, schein] of [[3.2, farbe, 34], [1.5, farbe, 16], [1, "#fff", 8]] as const) {
    cx.lineWidth = breite * faktor;
    cx.strokeStyle = ton;
    cx.shadowBlur = schein * leuchten;
    cx.globalAlpha = ton === farbe ? 0.55 : 1;
    cx.beginPath();
    punkte.forEach(([x, y]) => cx.lineTo(x, y));
    cx.stroke();
  }
}

/** Woher die Blitze kommen: Stufe 2 von oben, 3 und 4 von den Rändern, ab 5 aus der Mitte heraus. */
function bahnen(stufe: number, w: number, h: number): [Punkt, Punkt][] {
  const mitte: Punkt = [w / 2, h * 0.45];
  if (stufe < 3) return [[[w / 2, -10], mitte]];
  if (stufe < 5) return ([[0, 0], [w, h], [w, 0], [0, h]] as Punkt[]).slice(0, stufe).map((ecke) => [ecke, mitte]);
  const anzahl = Math.min(2 + stufe * 2, 16);
  const weite = Math.min(w, h) * (0.25 + Math.min(stufe, 7) * 0.09);
  return Array.from({ length: anzahl }, (_, i) => {
    const winkel = (i / anzahl) * 2 * Math.PI + Math.random() * 0.4;
    return [mitte, [mitte[0] + Math.cos(winkel) * weite, mitte[1] + Math.sin(winkel) * weite]];
  });
}

function male(canvas: HTMLCanvasElement, stufe: number) {
  const cx = canvas.getContext("2d");
  if (!cx) return;
  const [w, h, dpr] = [window.innerWidth, window.innerHeight, window.devicePixelRatio];
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  cx.scale(dpr, dpr);
  const breite = (1.6 + Math.min(stufe, 7) * 0.75) * (stufe < 5 ? 1 : 0.6);
  const [a, b] = farben(stufe);
  bahnen(stufe, w, h).forEach(([von, bis], i) => {
    const haupt = zacken(von, bis, Math.hypot(bis[0] - von[0], bis[1] - von[1]) * 0.16);
    strich(cx, haupt, breite, i % 2 ? b : a);
    for (let j = 0; j < Math.min(stufe - 1, 4); j++) {
      const ab = haupt[Math.floor(haupt.length * (0.25 + Math.random() * 0.5))];
      const [winkel, weit] = [Math.random() * 2 * Math.PI, 40 + stufe * 14];
      strich(cx, zacken(ab, [ab[0] + Math.cos(winkel) * weit, ab[1] + Math.sin(winkel) * weit], weit * 0.18), breite * 0.5, b);
    }
  });
}

/** Kleiner Einschlag quer durch die abgehakte Karte. Die Zeichenfläche ragt über ihren Rand, seitlich nur bis zum Seitenrand, sonst ließe sich die Seite schieben. */
export function kartenEinschlag(karte: HTMLElement, stufe: number) {
  if (reducedMotion()) return;
  const st = Math.min(stufe, 7);
  const canvas = teil(karte, "canvas", "lohn-blitz", [{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], 650 + st * 60) as HTMLCanvasElement;
  const [w, h, dpr] = [canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio];
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const cx = canvas.getContext("2d");
  if (!cx) return;
  cx.scale(dpr, dpr);
  const [a, b] = farben(stufe);
  for (let i = 0; i < 1 + Math.ceil(st / 2); i++) {
    const haupt = zacken([40, h / 2], [w - 16, h / 2 + (Math.random() - 0.5) * 50], 34);
    strich(cx, haupt, 1.4 + st * 0.3, i % 2 ? b : a);
    for (let j = 0; j < Math.min(st, 4); j++) {
      const [x, y] = haupt[Math.floor(Math.random() * haupt.length)];
      strich(cx, zacken([x, y], [x + 30 + Math.random() * 30, y + (Math.random() - 0.5) * 60], 12), 0.8, b);
    }
  }
}

function teil(eltern: HTMLElement, tag: string, className: string, frames: Keyframe[], duration: number): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  eltern.append(e);
  e.animate(frames, { duration, fill: "both" });
  return e;
}

/** Beim Abhaken einer Unteraufgabe läuft Strom die Linie entlang zu den direkt anliegenden offenen Unteraufgaben. */
export function unterBlitz(sub: HTMLElement) {
  const box = sub.querySelector<HTMLElement>(".box");
  const liste = sub.parentElement;
  if (!box || !liste || reducedMotion()) return;
  box.animate([{ transform: "scale(.7)" }, { transform: "scale(1.18)", offset: 0.45 }, { transform: "none" }], { duration: 280, easing: "ease-out" });
  const farbe = getComputedStyle(sub).getPropertyValue("--glow").trim();
  const oben = liste.getBoundingClientRect();
  const von = box.getBoundingClientRect();
  for (const nachbar of [sub.previousElementSibling, sub.nextElementSibling]) {
    const ziel = nachbar?.matches(".subtask:not(.done)") && nachbar.querySelector(".box");
    if (!ziel) continue;
    const bis = ziel.getBoundingClientRect();
    const runter = bis.top > von.top;
    const [start, ende] = runter ? [von.bottom, bis.top] : [bis.bottom, von.top];
    const dauer = 420;
    const canvas = teil(liste, "canvas", "unter-blitz", [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], dauer) as HTMLCanvasElement;
    const [w, h, dpr] = [40, ende - start, window.devicePixelRatio];
    Object.assign(canvas.style, { left: `${von.left + von.width / 2 - w / 2 - oben.left}px`, top: `${start - oben.top}px`, width: `${w}px`, height: `${h}px` });
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const cx = canvas.getContext("2d");
    cx?.scale(dpr, dpr);
    const male = (t: number) => {
      if (!cx) return;
      const weit = h * Math.min(1, 0.35 + t * 1.6);
      cx.clearRect(0, 0, w, h);
      strich(cx, zacken([w / 2, runter ? 0 : h], [w / 2, runter ? weit : h - weit], 9), 1.1, farbe, 0.35);
    };
    male(0);
    let bild = 0;
    const timer = setInterval(() => male((++bild * 55) / dauer), 55);
    setTimeout(() => {
      clearInterval(timer);
      canvas.remove();
    }, dauer);
    const ruhe = { boxShadow: `0 0 6px ${farbe}`, transform: "none" };
    ziel.animate([ruhe, { boxShadow: `0 0 18px 4px ${farbe}`, transform: "scale(1.15)", offset: 0.35 }, ruhe], { duration: 520, delay: 170 });
  }
}

/** Blitz in der Bildschirmmitte, mit jeder Stufe krasser. Entfernt sich selbst. */
export function komboEinschlag(stufe: number) {
  document.querySelector(".kombo-fx")?.remove();
  const st = Math.min(stufe, 7);
  const [a, b] = farben(stufe);
  const fx = document.createElement("div");
  fx.className = "kombo-fx";
  fx.setAttribute("aria-hidden", "true");
  fx.style.setProperty("--a", a);
  fx.style.setProperty("--b", b);
  document.body.append(fx);
  const dauer = 1150 + st * 90;
  setTimeout(() => fx.remove(), Math.max(dauer, 1500));

  const ruhig = reducedMotion();
  if (!ruhig) {
    teil(fx, "div", "kombo-licht", [{ opacity: 0.12 + st * 0.06 }, { opacity: 0 }], 600);
    const canvas = teil(fx, "canvas", "", [{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], 520 + st * 60) as HTMLCanvasElement;
    male(canvas, stufe);
    setTimeout(() => male(canvas, stufe), 130);
    if (stufe > 4) teil(fx, "div", "kombo-strahlen", [{ opacity: 0, transform: "scale(.3)" }, { opacity: 0.75, transform: "rotate(14deg)", offset: 0.25 }, { opacity: 0, transform: "rotate(50deg) scale(1.2)" }], 1500);
    const [x, y] = [window.innerWidth / 2, window.innerHeight * 0.45];
    welle(x, y, 240 + st * 56);
    if (stufe > 3) setTimeout(() => welle(x, y, 400 + st * 60), 120);
    funken(x, y, 12 + st * 10, 110 + st * 32);
    if (stufe > 2) {
      const weit = (st - 2) * 2;
      document.querySelector(".columns")?.animate([0, 1, -1, 0.7, -0.5, 0.2, 0].map((k) => ({ transform: `translate(${k * weit}px, ${-k * weit * 0.6}px)` })), { duration: 320 });
    }
  }
  const text = teil(
    fx,
    "div",
    "kombo-text",
    ruhig
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
      : [{ opacity: 0, transform: "scale(2.4)" }, { opacity: 1, transform: "scale(.92)", offset: 0.13 }, { opacity: 1, transform: "none", offset: 0.22 }, { opacity: 1, transform: "none", offset: 0.72 }, { opacity: 0, transform: "scale(1.25)" }],
    dauer,
  );
  const wort = document.createElement("span");
  wort.textContent = stufe > 4 ? "Strike" : "Kombo";
  const zahl = document.createElement("b");
  zahl.textContent = `×${stufe}`;
  zahl.style.fontSize = `${100 + st * 14}px`;
  text.append(wort, zahl);
}
