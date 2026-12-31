import type { ReactNode } from "react";

import "./abendzeile.css";

type Art = "tag" | "bauch" | "glueck" | "wahl" | "morgen" | "abend";

/** Gezeichnet auf 180 × 66. Die Mitte jeder Szene liegt rechts, links steht der Text. */
const SZENEN: Record<Art, ReactNode> = {
  // Der Tag als Kurve mit Höhen und Tiefen
  tag: (
    <>
      <linearGradient id="az-linie">
        <stop stopColor="#5B8CFF" />
        <stop offset="1" stopColor="#B37BFF" />
      </linearGradient>
      <linearGradient id="az-flaeche" x2="0" y2="1">
        <stop stopColor="#7B6CF6" stopOpacity=".55" />
        <stop offset="1" stopColor="#7B6CF6" stopOpacity="0" />
      </linearGradient>
      <path d="M0 48C18 48 22 30 40 32S66 50 84 42 106 14 126 18 150 34 180 16V66H0Z" fill="url(#az-flaeche)" />
      <path className="az-glanz" d="M0 48C18 48 22 30 40 32S66 50 84 42 106 14 126 18 150 34 180 16" fill="none" stroke="url(#az-linie)" strokeWidth="2.6" strokeLinecap="round" />
      <g className="az-glanz" fill="#fff">
        <circle cx="40" cy="32" r="4.2" />
        <circle cx="84" cy="42" r="4.2" />
        <circle cx="126" cy="18" r="4.2" />
      </g>
    </>
  ),
  bauch: (
    <g transform="translate(118 34)">
      <radialGradient id="az-kern">
        <stop stopColor="#C9FFE9" />
        <stop offset=".45" stopColor="#4FE3C1" />
        <stop offset="1" stopColor="#1B8FA8" />
      </radialGradient>
      <path d="M-52 4C-54-26-22-44 8-40S58-18 54 8 24 46-8 42-50 30-52 4Z" fill="#2FC9B4" opacity=".12" />
      <path d="M-37 3C-38-18-16-31 6-28S41-13 38 6 17 32-6 30-36 21-37 3Z" fill="#2FC9B4" opacity=".22" />
      <path className="az-glanz" d="M-22 2C-23-11-10-19 4-17S25-8 23 4 10 20-4 18-22 13-22 2Z" fill="url(#az-kern)" />
      <circle cx="-8" cy="-7" r="3.4" fill="#fff" opacity=".85" />
    </g>
  ),
  glueck: (
    <>
      {Array.from({ length: 26 }, (_, i) => (
        <circle key={i} cx={(i * 47) % 180} cy={((i * 29) % 64) + 1} r={0.5 + (i % 3) * 0.35} fill={["#fff", "#9DB8FF", "#FF9ACB"][i % 3]} opacity=".7" />
      ))}
      <path className="az-glanz" d="M66 44L92 24 118 34 142 14 160 40 118 34" fill="none" stroke="#FF5FB4" strokeWidth="1.6" />
      <g className="az-glanz" fill="#fff">
        <circle cx="66" cy="44" r="3.4" />
        <circle cx="92" cy="24" r="3.6" />
        <circle cx="142" cy="14" r="3.6" />
        <circle cx="160" cy="40" r="3.4" />
        <circle cx="118" cy="34" r="6" fill="#FFF3CF" />
      </g>
    </>
  ),
  // Ein Stern der Woche wird golden
  wahl: (
    <>
      <radialGradient id="az-gold">
        <stop stopColor="#FFD36B" stopOpacity=".55" />
        <stop offset="1" stopColor="#EC4FA8" stopOpacity="0" />
      </radialGradient>
      <circle cx="120" cy="33" r="46" fill="url(#az-gold)" />
      <path d="M58 46L84 18 120 33 152 12 170 48" fill="none" stroke="#FF5FB4" strokeWidth="1.4" opacity=".6" />
      <g fill="#fff" opacity=".75">
        <circle cx="58" cy="46" r="2.8" />
        <circle cx="84" cy="18" r="2.8" />
        <circle cx="152" cy="12" r="2.8" />
        <circle cx="170" cy="48" r="2.8" />
      </g>
      <path className="az-glanz" d="M120 11Q123 30 142 33 123 36 120 55 117 36 98 33 117 30 120 11Z" fill="#FFE3A0" />
    </>
  ),
  // Sonnenaufgang hinter Hügeln
  morgen: (
    <>
      <linearGradient id="az-sonne" x2="0" y2="1">
        <stop stopColor="#FFE3A0" />
        <stop offset="1" stopColor="#FF7A59" />
      </linearGradient>
      <radialGradient id="az-schein">
        <stop stopColor="#FFA84D" stopOpacity=".75" />
        <stop offset="1" stopColor="#EC4FA8" stopOpacity="0" />
      </radialGradient>
      <circle cx="120" cy="46" r="62" fill="url(#az-schein)" />
      <circle cx="120" cy="42" r="19" fill="url(#az-sonne)" />
      <path d="M0 62C30 44 52 46 78 52S132 58 180 38V66H0Z" fill="#7A2F86" />
      <path d="M0 70C40 56 72 58 104 62S150 62 180 52V66H0Z" fill="#43195F" />
    </>
  ),
  // Abendrot hinter einem Hügel, der erste Stern steht schon
  abend: (
    <>
      <linearGradient id="az-abendrot" x2="0" y2="1">
        <stop stopColor="#2B1157" />
        <stop offset=".55" stopColor="#A2357F" />
        <stop offset="1" stopColor="#FF8A5C" />
      </linearGradient>
      <rect width="180" height="66" fill="url(#az-abendrot)" />
      <path d="M0 62C30 56 50 55 72 51S140 38 180 48V66H0Z" fill="#2A0F45" />
      <circle cx="142" cy="21" r="1.2" fill="#fff" opacity=".85" />
    </>
  ),
};

/** Zeile der festen Abend-To-dos und der eingeklappten Gruppe „Abends“ in Heute: Text links, kleine Szene rechts. offen: nur für Zeilen, die eine Liste aufklappen. */
export function AbendZeile({ art, name, text, offen, onOpen }: { art: Art; name: string; text?: string; offen?: boolean; onOpen: () => void }) {
  return (
    <button type="button" className={`az az-${art}`} aria-expanded={offen} onClick={onOpen}>
      <svg viewBox="0 0 180 66" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {SZENEN[art]}
      </svg>
      <strong>{name}</strong>
      {text && <small>{text}</small>}
    </button>
  );
}
