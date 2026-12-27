import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("modern-screenshot", () => ({ domToBlob: vi.fn(async () => new Blob(["png"], { type: "image/png" })) }));

import { domToBlob } from "modern-screenshot";
import { renderImage, shareFile } from "./snapshot";

describe("snapshot", () => {
  let click: ReturnType<typeof vi.fn>;
  const file = new File(["png"], "a.png", { type: "image/png" });

  beforeEach(() => {
    click = vi.fn();
    vi.stubGlobal("document", { createElement: () => ({ click }) });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("renders a png file", async () => {
    const rendered = await renderImage({} as HTMLElement, "x.png");
    expect(rendered.name).toBe("x.png");
    expect(rendered.type).toBe("image/png");
  });

  it("drops glow shadows from the image", async () => {
    await renderImage({} as HTMLElement, "x.png");
    const clone = ((vi.mocked(domToBlob).mock.calls.at(-1) as unknown[])[1] as { onCloneEachNode: (n: Node) => void }).onCloneEachNode;
    const el = { style: { boxShadow: "0 0 8px pink" } } as unknown as Node;
    clone(el);
    clone({} as Node);
    expect((el as HTMLElement).style.boxShadow).toBe("none");
  });

  it("opens the share sheet", async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { canShare: () => true, share });
    expect(await shareFile(file)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file] });
  });

  it("treats closing the share sheet as cancelled", async () => {
    vi.stubGlobal("navigator", { canShare: () => true, share: vi.fn(async () => Promise.reject(new DOMException("x", "AbortError"))) });
    expect(await shareFile(file)).toBe("cancelled");
    vi.stubGlobal("navigator", { canShare: () => true, share: vi.fn(async () => Promise.reject(new Error("boom"))) });
    await expect(shareFile(file)).rejects.toThrow("boom");
  });

  it("copies when sharing is not available", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal("ClipboardItem", function ClipboardItem() {});
    expect(await shareFile(file)).toBe("copied");
    expect(write).toHaveBeenCalledOnce();
  });

  it("downloads a pdf instead of copying it", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal("ClipboardItem", function ClipboardItem() {});
    expect(await shareFile(new File(["pdf"], "a.pdf", { type: "application/pdf" }))).toBe("downloaded");
    expect(write).not.toHaveBeenCalled();
  });

  it("downloads as last resort", async () => {
    vi.stubGlobal("navigator", {});
    expect(await shareFile(file)).toBe("downloaded");
    expect(click).toHaveBeenCalledOnce();
  });
});
