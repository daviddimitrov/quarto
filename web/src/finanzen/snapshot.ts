import { domToBlob } from "modern-screenshot";

export type ShareResult = "shared" | "cancelled" | "copied" | "downloaded";

/** Bereich als PNG-Datei rendern. Vorab aufrufen: Safari erlaubt Teilen nur direkt im Klick. */
export async function renderImage(node: HTMLElement, filename: string): Promise<File> {
  const blob = await domToBlob(node, {
    scale: 3,
    backgroundColor: "#140826",
    type: "image/png",
    // Glow-Schatten rendert die Bibliothek als versetzte pinke Streifen
    onCloneEachNode: (n) => {
      if ("style" in n) (n as HTMLElement).style.boxShadow = "none";
    },
  });
  return new File([blob], filename, { type: "image/png" });
}

/**
 * Teilen-Menü öffnen (Telegram, WhatsApp, Kopieren …).
 * Ohne Teilen-Funktion (z. B. Desktop-Chrome): in die Zwischenablage, sonst Download.
 */
export async function shareFile(file: File): Promise<ShareResult> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      throw err;
    }
  }
  try {
    // Die Zwischenablage nimmt nur Bilder, ein PDF wird gleich heruntergeladen
    if (file.type !== "image/png" || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("kein Clipboard");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
    return "copied";
  } catch {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
    return "downloaded";
  }
}
