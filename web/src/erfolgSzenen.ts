/** Die Erfolgs-Animationen. Jede Szene liefert das Zeichnen eines Bildes zur Zeit `t` in Sekunden.
 *  Ausgewählt von David aus /mnt/project-files/design/erfolg-animationen/. */
import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { anteil, anziehen, bremsen, Buehne, FARBEN, federn, mische, TAU, zufall } from "./erfolgBuehne";
import { Ringe } from "./todo/Ringe";

type Szene = (b: Buehne) => (t: number, dt: number) => void;

const DAMPF = "#C9A9E6";
/** Davids Opal und Judiths Rubin. */
const [OPAL, RUBIN] = ["#CFFFF5", "#FF3D7F"];

/** Gekocht: Der Topf brodelt, der Deckel fliegt weg, Funken schießen heraus. */
const topf: Szene = (b) => {
  const { g, w, h, cx, farben } = b;
  const [cy, knall] = [h * 0.42, 1.05];
  const dampf = (y: number, s: number, waechst: number, dauer: number, deckung: number) =>
    b.teil({ x: cx + zufall(-70, 70), y, vx: zufall(-25, 25), vy: zufall(-170, -70), s, waechst, farbe: DAMPF, dauer, deckung, form: "dampf" });
  return (t, dt) => {
    const auf = t >= knall;
    const flug = anteil(t, knall, knall + 1.2);
    if (t > 0.35 && !auf && Math.random() < 0.8) dampf(cy - 45, 30, 60, 0.7, 0.35);
    if (auf) b.einmal("knall", () => b.funken(cx, cy - 40, 130, 620, 420));
    if (auf && t < knall + 0.55)
      for (let i = 0; i < 4; i++) b.teil({ x: cx + zufall(-55, 55), y: cy - 35, vx: zufall(-130, 130), vy: zufall(-900, -500), fall: 900, bremse: 0.6, s: zufall(10, 24), farbe: farben[i], dauer: zufall(0.9, 1.6) });
    if (auf && t < 2.4 && Math.random() < 0.35) dampf(cy - 40, 60, 90, 1.5, 0.09);

    b.schein(farben[2], cx, cy, 420 + Math.sin(t * 9) * 20, 0.25 + 0.35 * anteil(t, 0.3, knall) - 0.2 * flug);
    b.welle(cx, cy - 30, anteil(t, knall, knall + 0.6), w * 0.9);
    const j = anteil(t, 0.35, knall) ** 2 * 7;
    const sy = auf ? 1 + 0.18 * Math.exp(-6 * (t - knall)) * Math.cos(22 * (t - knall)) : 1 - 0.13 * anteil(t, knall - 0.15, knall);
    const deckel = auf ? { x: flug * 150, y: -1500 * flug + 900 * flug * flug, r: flug * 9 } : { x: zufall(-j, j), y: -Math.abs(Math.sin(t * 34)) * j * 1.6, r: zufall(-j, j) * 0.012 };
    b.bei(cx, h + 140 + (cy - h - 140) * federn(anteil(t, 0, 0.45)), b.m, 0, () => {
      g.scale(2 - sy, sy);
      b.neon(() => {
        b.linie(-82, 2, -108, 2);
        b.linie(82, 2, 108, 2);
      });
      b.neon(() => {
        b.linie(-82, -22, -82, 42);
        g.quadraticCurveTo(-82, 72, -52, 72);
        g.lineTo(52, 72);
        g.quadraticCurveTo(82, 72, 82, 42);
        g.lineTo(82, -22);
        g.closePath();
      });
      if (flug === 1) return;
      b.bei(deckel.x, deckel.y - 30, 1, deckel.r, () => {
        b.neon(() => {
          g.moveTo(-90, 0);
          g.quadraticCurveTo(-76, -44, 0, -46);
          g.quadraticCurveTo(76, -44, 90, 0);
          g.closePath();
        });
        b.neon(() => b.kreis(0, -56, 9));
      });
    });
    b.teileZeichnen(dt);
    b.aufleuchten(t, knall, 0.22, 0.5);
    b.wort(anteil(t, knall + 0.2, knall + 0.75), "60%");
  };
};

/** Einkauf: Der Wagen saust herein, Artikel fallen hinein, er saust davon. */
const wagen: Szene = (b) => {
  const { g, w, cx, cy, m, farben } = b;
  const los = 1.45;
  const artikel = [0, 1, 2, 4, 3].map((farbe, i) => ({ farbe: farben[farbe], x: [-30, 8, 40, -8, 26][i], ab: 0.6 + i * 0.13 }));
  return (t, dt) => {
    const herein = bremsen(anteil(t, 0, 0.6));
    const weg = anziehen(anteil(t, los, los + 0.45));
    const x = mische(-200, cx, herein) + weg * (w + 200);
    const neigung = (t < 0.6 ? -0.12 * (1 - herein) : 0.09 * Math.exp(-7 * (t - 0.6)) * Math.sin(18 * (t - 0.6))) - weg * 0.15;
    if (t < 0.55 || (t > los && t < los + 0.5))
      for (let i = 0; i < 5; i++) b.teil({ x: x - zufall(70, 120), y: cy + zufall(-60, 90), vx: -zufall(100, 500), vy: zufall(-20, 20), s: zufall(6, 18), farbe: farben[i], dauer: zufall(0.3, 0.8) });
    b.bei(x, cy, m * 1.1, neigung, () => {
      artikel.forEach((a, i) => {
        const q = anteil(t, a.ab, a.ab + 0.25);
        if (q <= 0) return;
        const y = mische(-460, i > 2 ? -42 : -16, anziehen(q));
        b.neon(() => (i % 2 ? b.kreis(a.x, y, 17) : g.roundRect(a.x - 15, y - 20, 30, 38, 6)), { breite: 4, fuellung: a.farbe, glanz: 14 });
      });
      b.neon(() => b.linie(-112, -62, -84, -62, -58, 34, 62, 34, 84, -34, -76, -34), { fuellung: null });
      b.neon(() => b.linie(-66, 0, 74, 0), { breite: 4, fuellung: null, glanz: 8 });
      for (const rad of [-40, 46]) b.neon(() => b.kreis(rad, 62, 11), { breite: 6 });
    });
    artikel.forEach((a, i) => t >= a.ab + 0.25 && b.einmal(`artikel${i}`, () => b.funken(x, cy - 20, 12, 260, 90)));
    if (t >= los) b.einmal("los", () => b.funken(cx, cy + 10, 90, 620, 60));
    b.teileZeichnen(dt);
    b.aufleuchten(t, los + 0.1);
    b.wort(anteil(t, los + 0.2, los + 0.7), "40%");
  };
};

/** Heute erledigt: Flug durch die Sterne, immer schneller, dann Lichtblitz und Ruhe. */
const sternenflug: Szene = (b) => {
  const { g, h, cx, farben } = b;
  const [cy, da] = [h * 0.46, 1.35];
  return (t, dt) => {
    const flug = t < da;
    const weite = flug ? t * 0.35 + t ** 3 * 0.5 : da * 0.35 + da ** 3 * 0.5 + (t - da) * 0.03;
    const streifen = flug ? anziehen(t / da) * 1.3 : 0.05;
    b.licht(() => {
      for (let i = 0; i < 130; i++) {
        const winkel = i * 2.399;
        const z = (i * i * 0.1373 + weite) % 1;
        const d = z * z * h * 0.75;
        const innen = d - Math.min(d, d * streifen + 2);
        Object.assign(g, { globalAlpha: Math.min(1, z * 1.6), strokeStyle: farben[i % 5], lineWidth: 1 + z * 3, lineCap: "round" });
        g.beginPath();
        b.linie(cx + Math.cos(winkel) * d, cy + Math.sin(winkel) * d, cx + Math.cos(winkel) * innen, cy + Math.sin(winkel) * innen);
        g.stroke();
      }
    });
    b.schein(farben[2], cx, cy, 80 + (flug ? 400 * anziehen(t / da) : 200), 0.7);
    if (!flug) b.einmal("da", () => b.funken(cx, cy, 130, 900, 0, { fall: 0 }));
    b.welle(cx, cy, anteil(t, da, da + 0.7), h * 0.6);
    b.teileZeichnen(dt);
    b.aufleuchten(t, da, 0.35, 0.95);
    b.wort(anteil(t, da + 0.1, da + 0.65), "42%");
  };
};

/** Morgen geplant: Die gestreifte Sonne sinkt hinter den Gitterboden, Sterne gehen auf. */
const sonne: Szene = (b) => {
  const { g, w, h, cx, m, farben } = b;
  const [horizont, r, unten] = [h * 0.5, 105 * m, 1.5];
  const himmel = g.createLinearGradient(0, 0, 0, horizont);
  himmel.addColorStop(0, "#140826");
  himmel.addColorStop(1, "#4A1240");
  return (t, dt) => {
    const q = anteil(t, 0.1, unten);
    const weg = q * q * (3 - 2 * q);
    const y = mische(horizont - 120 * m, horizont + 130 * m, weg);
    g.globalAlpha = 1 - 0.75 * weg;
    g.fillStyle = himmel;
    g.fillRect(0, 0, w, horizont);
    b.sterne(t, weg);
    b.schein("#EC4FA8", cx, Math.min(y, horizont), 520 * m, 0.7 * (1 - 0.6 * weg));

    const glut = g.createLinearGradient(0, y - r, 0, y + r);
    ["#FFD36B", "#FF7A45", "#EC4FA8"].forEach((f, i) => glut.addColorStop(i / 2, f));
    g.save();
    g.beginPath();
    for (let i = 0; i < 12; i++) {
      const oben = y - r + (i * r) / 6;
      const unterkante = Math.min(horizont, oben + r / 6 - (i > 4 ? (i - 4) * 1.7 * m : -1));
      if (unterkante > oben) g.rect(0, oben, w, unterkante - oben);
    }
    g.clip();
    g.fillStyle = glut;
    g.beginPath();
    b.kreis(cx, y, r);
    g.fill();
    g.restore();

    g.fillStyle = "#12061f";
    g.fillRect(0, horizont, w, h - horizont);
    const strich = (deckung: number, ...p: [number, number, number, number]) => {
      g.globalAlpha = deckung;
      g.beginPath();
      b.linie(...p);
      g.stroke();
    };
    Object.assign(g, { strokeStyle: farben[1], lineWidth: 1.6 });
    for (let i = -9; i <= 9; i++) strich(0.55, cx + i * 16, horizont, cx + i * 120, h);
    for (let i = 0; i < 9; i++) {
      const z = ((i + t * 1.2) % 9) / 9;
      const zeile = horizont + z * z * (h - horizont);
      strich(0.15 + 0.55 * z, 0, zeile, w, zeile);
    }
    Object.assign(g, { strokeStyle: "#FF8CCB", lineWidth: 2.5 });
    strich(1, 0, horizont, w, horizont);

    if (t >= unten)
      b.einmal("unten", () => {
        for (let i = 0; i < 80; i++) b.teil({ x: zufall(0, w), y: horizont, vx: zufall(-60, 60), vy: zufall(-420, -60), fall: 180, bremse: 0.6, s: zufall(6, 18), farbe: farben[i % 5], dauer: zufall(0.8, 1.5) });
      });
    b.teileZeichnen(dt);
    b.aufleuchten(t, unten, 0.3, 0.3, "#EC4FA8");
    b.wort(anteil(t, unten - 0.05, unten + 0.5), "22%");
  };
};

/** Monat abgeschlossen: Das Rad am Tresor dreht sich und rastet ein. */
const tresor: Szene = (b) => {
  const { g, w, cx, cy, m, farben } = b;
  const zu = 1.15;
  return (t, dt) => {
    const ruck = t > zu ? 1 - 0.1 * Math.exp(-9 * (t - zu)) * Math.cos(30 * (t - zu)) : 1;
    const riegel = 74 + 8 * bremsen(anteil(t, zu, zu + 0.12));
    b.beben(t, zu, 12);
    b.schein(farben[1], cx, cy, 380, 0.45);
    b.bei(cx, cy, m * federn(anteil(t, 0, 0.35)) * ruck, 0, () => {
      b.neon(() => g.roundRect(-118, -118, 236, 236, 28));
      b.neon(() => b.kreis(0, 0, 92), { breite: 9 });
      for (let i = 0; i < 8; i++) b.neon(() => b.kreis(Math.cos((i / 8) * TAU) * riegel, Math.sin((i / 8) * TAU) * riegel, 4), { breite: 4, glanz: 6 });
      g.rotate(TAU * 1.5 * bremsen(anteil(t, 0.3, zu)));
      for (let i = 0; i < 3; i++) {
        const [x, y] = [Math.cos((i / 3) * TAU) * 50, Math.sin((i / 3) * TAU) * 50];
        b.neon(() => b.linie(0, 0, x, y), { breite: 8 });
        b.neon(() => b.kreis(x, y, 7), { breite: 5, glanz: 8 });
      }
      b.neon(() => b.kreis(0, 0, 16));
    });
    if (t >= zu) b.einmal("zu", () => b.funken(cx, cy, 140, 720, 80));
    b.welle(cx, cy, anteil(t, zu, zu + 0.6), w);
    b.teileZeichnen(dt);
    b.aufleuchten(t, zu);
    b.wort(anteil(t, zu + 0.15, zu + 0.7), "64%");
  };
};

/** Sparziel erreicht: Der Ring läuft voll, platzt in Münzen, ein Haken bleibt. */
const ring: Szene = (b) => {
  const { g, w, cx, cy, m, farben } = b;
  const [voll, r] = [1.3, 92 * m];
  return (t, dt) => {
    const q = t < voll ? anteil(t, 0.1, voll - 0.1) ** 1.6 : 1;
    b.schein(farben[1], cx, cy, 200 + 220 * q, 0.5);
    if (t < voll) {
      const a = -Math.PI / 2 + q * TAU;
      Object.assign(g, { lineWidth: 20, strokeStyle: "#ffffff1c" });
      g.beginPath();
      b.kreis(cx, cy, r);
      g.stroke();
      b.bei(cx, cy, 1, 0, () => {
        b.neon(() => g.arc(0, 0, r, -Math.PI / 2, a), { breite: 20, fuellung: null, glanz: 20 + 30 * q });
        b.schrift(`${Math.round(q * 100)} %`, 42, "#FCEFFF");
      });
      b.teil({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, vx: Math.sin(a) * 160 + zufall(-60, 60), vy: -Math.cos(a) * 160 + zufall(-60, 60), s: zufall(10, 22), farbe: farben[4], dauer: 0.5 });
    } else {
      b.einmal("voll", () => {
        for (let i = 0; i < 120; i++) {
          const [x, y, v] = [Math.cos((i / 120) * TAU), Math.sin((i / 120) * TAU), zufall(200, 760)];
          b.teil({ x: cx + x * r, y: cy + y * r, vx: x * v, vy: y * v, fall: 300, bremse: 1, s: zufall(10, 26), farbe: farben[i % 5], dauer: zufall(0.8, 1.6) });
        }
        b.muenzen(cx, cy, 26, 760, 260);
      });
      b.bei(cx, cy, m * 1.3 * federn(anteil(t, voll, voll + 0.35)), 0, () => b.neon(() => b.haken(anteil(t, voll, voll + 0.25)), { breite: 15, fuellung: null, glanz: 36 }));
    }
    b.welle(cx, cy, anteil(t, voll, voll + 0.6), w);
    b.teileZeichnen(dt);
    b.aufleuchten(t, voll);
    b.wort(anteil(t, voll + 0.15, voll + 0.7), "60%");
  };
};

/** Ganz abgezahlt: Die Kette spannt sich und reißt. */
const kette: Szene = (b) => {
  const { g, w, cx, cy, m } = b;
  const riss = 1.05;
  return (t, dt) => {
    const danach = Math.max(0, t - riss);
    const j = danach ? 0 : 7 * anteil(t, 0.3, riss) ** 2;
    b.beben(t, riss, 16);
    for (const seite of [-1, 1])
      for (let i = 0; i < 4; i++) {
        const x = cx + seite * ((i + 0.5) * 54 * m + mische(w / 2, 0, bremsen(anteil(t, 0, 0.35))) + danach * (620 + i * 90));
        const y = cy + danach * danach * 700 - danach * (160 - i * 50);
        b.bei(x + zufall(-j, j), y + zufall(-j, j), m, seite * danach * (5 - i), () =>
          (i + (seite > 0 ? 1 : 0)) % 2 ? b.neon(() => g.roundRect(-34, -17, 68, 34, 17), { breite: 10, fuellung: null }) : b.neon(() => g.roundRect(-34, -6, 68, 12, 6), { breite: 8 }),
        );
      }
    if (!danach) b.schein("#FFA84D", cx, cy, 60 + 260 * anteil(t, 0.4, riss) ** 2, 0.9);
    else b.einmal("riss", () => b.funken(cx, cy, 170, 860, 80));
    b.welle(cx, cy, anteil(t, riss, riss + 0.6), w);
    b.teileZeichnen(dt);
    b.aufleuchten(t, riss, 0.25, 0.75);
    b.wort(anteil(t, riss + 0.15, riss + 0.7), "42%");
  };
};

/** Film gesehen: Die Filmklappe schlägt zu. */
const klappe: Szene = (b) => {
  const { g, w, cx, cy, m, farben } = b;
  const zu = 0.95;
  return (t, dt) => {
    const offen = t < zu ? -0.62 * bremsen(anteil(t, 0.25, 0.6)) * (1 - anziehen(anteil(t, 0.78, zu))) : 0;
    b.beben(t, zu, 16);
    b.schein(farben[1], cx, cy, 360, 0.4);
    b.bei(cx, cy + 10, m * federn(anteil(t, 0, 0.3)) * (t > zu ? 1 + 0.1 * Math.exp(-8 * (t - zu)) : 1), 0, () => {
      b.neon(() => g.roundRect(-112, -40, 224, 134, 12));
      if (t > zu) b.bei(0, 28, 0.8, 0, () => b.neon(() => b.haken(anteil(t, zu, zu + 0.25)), { breite: 13, fuellung: null }));
      b.bei(-112, -58, 1, offen, () => {
        b.neon(() => g.roundRect(0, -15, 224, 30, 6));
        g.fillStyle = farben[1];
        g.beginPath();
        for (let i = 0; i < 5; i++) b.linie(14 + i * 44, 12, 28 + i * 44, -12, 48 + i * 44, -12, 34 + i * 44, 12);
        g.fill();
      });
    });
    if (t >= zu)
      b.einmal("zu", () => {
        for (let i = 0; i < 110; i++) {
          const seite = i % 2 ? 1 : -1;
          b.teil({ x: cx + seite * zufall(0, 110), y: cy - 48, vx: seite * zufall(60, 760), vy: zufall(-420, 160), fall: 500, bremse: 1, s: zufall(8, 24), farbe: farben[i % 5], dauer: zufall(0.7, 1.5) });
        }
      });
    b.welle(cx, cy - 40, anteil(t, zu, zu + 0.6), w);
    b.teileZeichnen(dt);
    b.aufleuchten(t, zu);
    b.wort(anteil(t, zu + 0.2, zu + 0.75), "64%");
  };
};

/** Geschenk verschenkt: Das Paket wackelt, der Deckel fliegt weg. */
const paket: Szene = (b) => {
  const { g, cx, m, farben } = b;
  const [cy, auf] = [b.cy + 30, 1.05];
  const band = { farbe: farben[3] };
  return (t, dt) => {
    const j = t > 0.3 && t < auf ? 7 * anteil(t, 0.3, auf) : 0;
    const flug = anteil(t, auf, auf + 1.1);
    const wackeln = zufall(-j, j);
    const da = m * federn(anteil(t, 0, 0.3));
    b.schein(farben[1], cx, cy, 360, 0.45);
    if (t >= auf) b.einmal("auf", () => b.funken(cx, cy - 40, 170, 720, 360));
    if (t > auf && t < auf + 0.5) b.funken(cx, cy - 40, 4, 420, 620);
    b.bei(cx + wackeln, cy, da * (t > auf ? 1 + 0.14 * Math.exp(-7 * (t - auf)) * Math.cos(20 * (t - auf)) : 1), 0, () => {
      b.neon(() => g.roundRect(-76, -12, 152, 100, 10));
      b.neon(() => b.linie(0, -8, 0, 86), { breite: 9, ...band });
    });
    if (flug < 1)
      b.bei(cx + wackeln + flug * 120, cy - 900 * flug + 500 * flug * flug, da, flug * 7 + wackeln * 0.01, () => {
        b.neon(() => g.roundRect(-88, -42, 176, 34, 8));
        b.neon(
          () => {
            g.moveTo(0, -44);
            g.bezierCurveTo(-54, -96, -76, -46, 0, -44);
            g.bezierCurveTo(54, -96, 76, -46, 0, -44);
          },
          { breite: 6, ...band },
        );
      });
    b.teileZeichnen(dt);
    b.aufleuchten(t, auf);
    b.wort(anteil(t, auf + 0.2, auf + 0.75), "64%");
  };
};

/** Gutschein eingelöst: Das Herz schlägt zweimal und zerspringt in viele kleine. */
const herz: Szene = (b) => {
  const { w, cx, cy, m, farben } = b;
  const knall = 1.3;
  const schlag = (t: number, ab: number) => (t > ab ? 0.3 * Math.exp(-9 * (t - ab)) : 0);
  return (t, dt) => {
    for (const ab of [0.25, 0.8]) b.welle(cx, cy, anteil(t, ab, ab + 0.5), w * 0.55, farben[1]);
    if (t < knall) {
      const s = 1 + [0.25, 0.42, 0.8, 0.97].reduce((summe, ab) => summe + schlag(t, ab), 0) + 0.5 * anziehen(anteil(t, 1.05, knall));
      b.schein(farben[1], cx, cy, 330 * s, 0.6);
      b.bei(cx, cy, m * 1.7 * s * federn(anteil(t, 0, 0.25)), 0, () => b.neon(() => b.herz(), { breite: 5, fuellung: farben[2] }));
    } else
      b.einmal("knall", () => {
        b.funken(cx, cy, 90, 760, 60);
        for (let i = 0; i < 60; i++) b.funken(cx, cy, 1, 680, 120, { fall: 160, s: zufall(14, 44), farbe: farben[i % 3], dauer: zufall(1, 1.9), form: "herz" });
      });
    b.welle(cx, cy, anteil(t, knall, knall + 0.6), w);
    b.teileZeichnen(dt);
    b.aufleuchten(t, knall);
    b.wort(anteil(t, knall + 0.15, knall + 0.7), "42%");
  };
};

/** Retro abgeschlossen: Davids Opalring und Judiths Rubinring fliegen aufeinander zu und verschlingen sich. */
const ringe: Szene = (b) => {
  const { w, cx, cy } = b;
  const da = 1.05;
  const breite = Math.min(320, w * 0.8);
  /** Eine Einheit der Ringzeichnung in Pixeln, die Zeichnung ist 70 breit und 43 hoch. */
  const einheit = breite / 70;
  const halter = document.createElement("div");
  halter.className = "erfolg-ringe";
  Object.assign(halter.style, { width: `${breite}px`, left: `${cx - breite / 2}px`, top: `${cy - einheit * 21.5}px` });
  b.ebene.append(halter);
  createRoot(halter).render(createElement(Ringe, { links: true, rechts: true }));
  return (t, dt) => {
    const nah = anteil(t, 0, da) ** 1.6;
    const prall = t > da ? Math.exp(-6 * (t - da)) * Math.cos(18 * (t - da)) * 5 : 0;
    const abstand = mische((w * 0.65) / einheit, 0, nah) + prall;
    // Ringe.tsx zeichnet abwechselnd Opal- und Rubinteile, lose Pfade sind die Schatten an den Kreuzungen
    halter.querySelectorAll<SVGGElement>("svg > g").forEach((teil, i) => {
      teil.style.transform = `translateX(${i % 2 ? abstand : -abstand}px)`;
    });
    halter.querySelectorAll<SVGPathElement>("svg > path").forEach((schatten) => (schatten.style.opacity = abstand < 0.3 && t > da ? "1" : "0"));
    for (const [seite, farbe] of [[-1, OPAL], [1, RUBIN]] as const) {
      const x = cx + seite * (abstand + 14) * einheit;
      b.schein(farbe, x, cy, 300, 0.35);
      if (t < da) b.teil({ x, y: cy + zufall(-50, 50), vx: seite * 260, vy: 0, s: zufall(10, 24), farbe, dauer: 0.5 });
    }
    if (t >= da)
      b.einmal("da", () => {
        b.funken(cx, cy, 80, 760, 80, { farbe: OPAL });
        b.funken(cx, cy, 80, 760, 80, { farbe: RUBIN });
        b.funken(cx, cy, 40, 560, 80, { farbe: "#FFD58A" });
      });
    b.welle(cx, cy, anteil(t, da, da + 0.6), w, "#FFD58A");
    b.teileZeichnen(dt);
    b.aufleuchten(t, da);
    b.wort(anteil(t, da + 0.25, da + 0.8), "60%");
  };
};

/** Alle Dates geschafft: Zwei Kometen in Opal und Rubin umkreisen sich und verschmelzen. */
const kometen: Szene = (b) => {
  const { w, h, cx, farben } = b;
  const [cy, da] = [h * 0.42, 1.3];
  return (t, dt) => {
    b.sterne(t, 0.7);
    if (t < da) {
      const q = t / da;
      const radius = w * 0.62 * (1 - q ** 1.7);
      for (const [versatz, farbe] of [[0, OPAL], [Math.PI, RUBIN]] as const) {
        const a = q ** 1.5 * 13 + versatz;
        const [x, y] = [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius * 1.15];
        for (let i = 0; i < 4; i++) b.teil({ x: x + zufall(-4, 4), y: y + zufall(-4, 4), vx: zufall(-26, 26), vy: zufall(-26, 26), s: zufall(14, 34), waechst: -22, farbe, dauer: zufall(0.3, 0.75), deckung: 0.8, form: "punkt" });
        b.schein(farbe, x, y, 90, 1);
        b.schein("#FFFFFF", x, y, 30, 1);
      }
    } else {
      b.einmal("da", () => {
        b.funken(cx, cy, 90, 820, 40, { farbe: OPAL });
        b.funken(cx, cy, 90, 820, 40, { farbe: RUBIN });
        for (let i = 0; i < 26; i++) b.funken(cx, cy, 1, 560, 80, { fall: 140, bremse: 1, s: zufall(16, 40), farbe: i % 2 ? farben[0] : RUBIN, dauer: zufall(1, 1.8), form: "herz" });
      });
      b.schein(farben[1], cx, cy, 420, 0.55 * (1 - 0.5 * anteil(t, da, 3)));
    }
    b.welle(cx, cy, anteil(t, da, da + 0.6), w, OPAL);
    b.welle(cx, cy, anteil(t, da + 0.12, da + 0.8), w, RUBIN);
    b.teileZeichnen(dt);
    b.aufleuchten(t, da, 0.3, 0.8);
    b.wort(anteil(t, da + 0.15, da + 0.7), "40%");
  };
};

/** Tagebuch ausgefüllt: Die Kurve von der Karte zieht über den Bildschirm und leuchtet auf. */
const kurve: Szene = (b) => {
  const { g, w, h, farben } = b;
  const [mitte, da] = [h * 0.4, 1.15];
  return (t, dt) => {
    const q = anteil(t, 0.05, da);
    const nach = t > da ? Math.exp(-3 * (t - da)) * Math.sin(9 * (t - da)) * 30 : 0;
    const y = (u: number) => mitte + 40 - Math.sin(u * 9 + 0.6) * (44 + nach) - Math.sin(u * 4.3) * 34 - u * 40;
    const pfad = () => {
      for (let i = 0; i <= 70; i++) g.lineTo((i / 70) * q * w, y((i / 70) * q));
    };
    const tiefe = g.createLinearGradient(0, mitte - 90, 0, mitte + 260);
    tiefe.addColorStop(0, `${farben[1]}${t > da ? "aa" : "55"}`);
    tiefe.addColorStop(1, `${farben[1]}00`);
    g.fillStyle = tiefe;
    g.beginPath();
    pfad();
    g.lineTo(q * w, mitte + 260);
    g.lineTo(0, mitte + 260);
    g.fill();
    b.neon(pfad, { breite: t > da ? 9 : 6, farbe: farben[2], fuellung: null, glanz: t > da ? 40 : 22 });
    for (let i = 0; i < 5; i++) {
      const u = 0.1 + i * 0.2;
      if (q < u) continue;
      b.einmal(`punkt${i}`, () => b.funken(w * u, y(u), 16, 260, 40));
      const s = 1 + 0.9 * Math.exp(-7 * (t - 0.05 - u * (da - 0.05)));
      b.schein("#FFFFFF", w * u, y(u), 44 * s, 1);
      g.fillStyle = "#FFFFFF";
      g.beginPath();
      b.kreis(w * u, y(u), 6 * s);
      g.fill();
    }
    if (t < da) {
      b.schein(farben[0], q * w, y(q), 110, 1);
      b.schein("#FFFFFF", q * w, y(q), 36, 1);
      for (let i = 0; i < 3; i++) b.teil({ x: q * w, y: y(q), vx: zufall(-200, -20), vy: zufall(-90, 90), s: zufall(8, 20), farbe: farben[i], dauer: zufall(0.3, 0.7) });
    } else
      b.einmal("da", () => {
        for (let i = 0; i < 130; i++) b.teil({ x: (i / 130) * w, y: y(i / 130), vx: zufall(-50, 50), vy: zufall(-620, -80), fall: 420, bremse: 0.9, s: zufall(8, 22), farbe: farben[i % 5], dauer: zufall(0.8, 1.7) });
      });
    b.teileZeichnen(dt);
    b.aufleuchten(t, da, 0.25, 0.45);
    b.wort(anteil(t, da + 0.1, da + 0.65), "58%");
  };
};

/** Bauchtagebuch ausgefüllt: Die wabernde Kugel von der Karte kommt zur Ruhe. */
const kugel: Szene = (b) => {
  const { g, w, cx, cy, m, farben } = b;
  const ruhe = 1.25;
  return (t, dt) => {
    const unruhe = (1 - anteil(t, 0.2, ruhe)) ** 1.3;
    const r = Math.max(1, 86 * m * federn(anteil(t, 0, 0.35)) * (t > ruhe ? 1 + 0.14 * Math.exp(-4 * (t - ruhe)) * Math.cos(12 * (t - ruhe)) : 1));
    const form = (groesse: number, versatz: number) => () => {
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU;
        const d = r * groesse * (1 + unruhe * (0.17 * Math.sin(3 * a + t * 13 + versatz) + 0.13 * Math.sin(5 * a - t * 17) + 0.08 * Math.sin(8 * a + t * 25)));
        g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      }
      g.closePath();
    };
    b.schein(farben[1], cx, cy, 420 + Math.sin(t * 5) * 20, 0.55);
    g.globalAlpha = 0.16;
    g.fillStyle = farben[1];
    for (const s of [1.5, 1.25]) {
      g.beginPath();
      form(s, s)();
      g.fill();
    }
    g.globalAlpha = 1;
    const glanz = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.05, cx, cy, r * 1.15);
    [farben[4], farben[1], farben[2]].forEach((f, i) => glanz.addColorStop([0, 0.35, 1][i], f));
    b.neon(form(1, 0), { breite: 4, farbe: farben[0], fuellung: glanz, glanz: 34 });
    if (Math.random() < unruhe) b.teil({ x: cx + zufall(-r, r), y: cy + zufall(-r, r), vx: zufall(-160, 160), vy: zufall(-160, 160), s: zufall(8, 20), farbe: farben[3], dauer: 0.6, form: "punkt" });
    if (t >= ruhe) {
      b.einmal("ruhe", () => b.funken(cx, cy, 110, 560, 60, { fall: 120 }));
      b.bei(cx, cy, m * 0.85, 0, () => b.neon(() => b.haken(anteil(t, ruhe, ruhe + 0.25)), { breite: 15, farbe: "#FFFFFF", fuellung: null, glanz: 20 }));
    }
    for (let i = 0; i < 3; i++) b.welle(cx, cy, anteil(t, ruhe + i * 0.2, ruhe + 0.9 + i * 0.2), w * 0.8, farben[i % 2]);
    b.teileZeichnen(dt);
    b.aufleuchten(t, ruhe, 0.3, 0.35);
    b.wort(anteil(t, ruhe + 0.15, ruhe + 0.7), "62%");
  };
};

export const SZENEN = {
  topf: { szene: topf, farben: FARBEN.gold },
  wagen: { szene: wagen, farben: FARBEN.gold },
  sternenflug: { szene: sternenflug, farben: FARBEN.blau },
  sonne: { szene: sonne, farben: FARBEN.blau },
  tresor: { szene: tresor, farben: FARBEN.pink },
  ring: { szene: ring, farben: FARBEN.pink },
  kette: { szene: kette, farben: FARBEN.pink },
  klappe: { szene: klappe, farben: FARBEN.tuerkis },
  paket: { szene: paket, farben: FARBEN.tuerkis },
  herz: { szene: herz, farben: FARBEN.pink },
  ringe: { szene: ringe, farben: FARBEN.tuerkis },
  kometen: { szene: kometen, farben: FARBEN.pink },
  kurve: { szene: kurve, farben: FARBEN.blau },
  kugel: { szene: kugel, farben: FARBEN.tuerkis },
};
