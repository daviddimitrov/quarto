import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** QR-Code als SVG aus React-Elementen, ohne innerHTML. Weiß mit Rand, damit Kameras ihn im Dunkelmodus lesen. */
export function Qr({ text, size = 184 }: { text: string; size?: number }) {
  const cells = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const dark: string[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push(`M${c + 2} ${r + 2}h1v1h-1z`);
    return { n: n + 4, path: dark.join("") };
  }, [text]);
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${cells.n} ${cells.n}`} role="img" aria-label="QR-Code für die Authenticator-App" shapeRendering="crispEdges">
      <rect width={cells.n} height={cells.n} fill="#fff" />
      <path d={cells.path} fill="#000" />
    </svg>
  );
}
