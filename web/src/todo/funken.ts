const FARBEN = ["#5B8CFF", "#7B6CF6", "#B37BFF", "#EC4FA8", "#FF7A45", "#FFD36B"];

/** Ein Lichtteil über der ganzen Seite, das sich nach seiner Animation selbst entfernt. */
function licht(className: string, x: number, y: number, size: number, farbe: string, frames: Keyframe[], options: KeyframeAnimationOptions): HTMLElement {
  const e = document.createElement("div");
  e.className = className;
  e.setAttribute("aria-hidden", "true");
  Object.assign(e.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, color: farbe });
  document.body.append(e);
  e.animate(frames, { fill: "both", ...options }).onfinish = () => e.remove();
  return e;
}

export function funken(x: number, y: number, anzahl: number, weite: number) {
  for (let i = 0; i < anzahl; i++) {
    const winkel = ((i + Math.random() / 2) / anzahl) * 2 * Math.PI;
    const d = weite * (0.45 + Math.random() * 0.75);
    const [dx, dy] = [Math.cos(winkel) * d, Math.sin(winkel) * d];
    licht("lohn-funke", x, y, 3 + Math.random() * 5, FARBEN[i % FARBEN.length], [
      { transform: "none", opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px)`, opacity: 1, offset: 0.55, easing: "ease-in" },
      { transform: `translate(${dx * 1.12}px, ${dy + 38}px) scale(0)`, opacity: 0 },
    ], { duration: 650 + Math.random() * 450, easing: "cubic-bezier(.1, .8, .3, 1)" });
  }
}

export function welle(x: number, y: number, size: number) {
  licht("lohn-welle", x, y, size, "#fff", [{ transform: "scale(.08)", opacity: 1 }, { transform: "none", opacity: 0 }], { duration: 560, easing: "cubic-bezier(.1, .7, .3, 1)" });
}
