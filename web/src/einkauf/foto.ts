import type { ImportImage } from "./api";

/** Längste Kante für die KI. Größer bringt beim Lesen nichts, kostet aber mehr Tokens (etwa Breite × Höhe / 750). */
export const MAX_EDGE = 1568;

/** Neue Größe, damit die längste Kante höchstens `max` ist. Kleinere Bilder bleiben, wie sie sind. */
export function fitSize(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** `data:image/jpeg;base64,…` ohne Vorspann. */
export const base64Of = (dataUrl: string): string => dataUrl.slice(dataUrl.indexOf(",") + 1);

function load(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Foto lässt sich nicht öffnen"));
    };
    img.src = url;
  });
}

/** Foto verkleinern und als JPEG schicken. Safari öffnet auch HEIC vom iPhone, die Ausrichtung übernimmt der Browser. */
export async function shrinkImage(file: File): Promise<ImportImage> {
  const img = await load(file);
  const { width, height } = fitSize(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Foto lässt sich nicht verkleinern");
  ctx.drawImage(img, 0, 0, width, height);
  return { media_type: "image/jpeg", data: base64Of(canvas.toDataURL("image/jpeg", 0.82)) };
}
