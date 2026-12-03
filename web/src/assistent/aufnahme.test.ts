import { afterEach, describe, expect, it, vi } from "vitest";

import { Aufnahme, base64, MAX_MS, rms, Stille, toPcm16 } from "./aufnahme";

describe("toPcm16", () => {
  it("rechnet 48 kHz auf 16 kHz herunter (Mittelwert je drei Samples)", () => {
    const out = toPcm16(new Float32Array([1, 1, 1, -1, -1, -1, 0.5, 0.5, 0.5]), 48_000);
    expect(Array.from(out)).toEqual([32767, -32768, 16383]);
  });
  it("lässt 16 kHz und begrenzt auf -1 bis 1", () => {
    expect(Array.from(toPcm16(new Float32Array([2, -2, 0]), 16_000))).toEqual([32767, -32768, 0]);
  });
});

describe("rms", () => {
  it("misst die Lautstärke", () => {
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array([]))).toBe(0);
  });
});

describe("base64", () => {
  it("kodiert auch große Puffer", () => {
    expect(base64(new Uint8Array([1, 0, 255]))).toBe("AQD/");
    expect(base64(new Uint8Array(100_000)).length).toBe(133_336);
  });
});

describe("Stille", () => {
  it("hört nach einer Pause nach dem Sprechen auf", () => {
    const s = new Stille(0);
    expect(s.weiter(100, false)).toBeNull();
    expect(s.weiter(500, true)).toBeNull();
    expect(s.hatGesprochen).toBe(true);
    expect(s.weiter(1500, false)).toBeNull();
    expect(s.weiter(1800, false)).toBe("fertig");
  });
  it("gibt auf, wenn niemand spricht", () => {
    const s = new Stille(0);
    expect(s.weiter(6900, false)).toBeNull();
    expect(s.weiter(7000, false)).toBe("nichts");
  });
  it("hört spätestens nach der Höchstdauer auf", () => {
    const s = new Stille(0);
    s.weiter(100, true);
    expect(s.weiter(MAX_MS, true)).toBe("lang");
    expect(new Stille(0).weiter(MAX_MS, false)).toBe("nichts");
  });
});

describe("Aufnahme", () => {
  let proc: { onaudioprocess: ((e: unknown) => void) | null; connect: () => void };
  let now = 0;
  const stop = vi.fn();
  const close = vi.fn(() => Promise.resolve());

  function setup(getUserMedia: () => Promise<unknown>) {
    proc = { onaudioprocess: null, connect: vi.fn() };
    class Ctx {
      sampleRate = 48_000;
      destination = {};
      resume = vi.fn(() => Promise.resolve());
      close = close;
      createMediaStreamSource = () => ({ connect: vi.fn() });
      createScriptProcessor = () => proc;
    }
    vi.stubGlobal("AudioContext", Ctx);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    vi.spyOn(performance, "now").mockImplementation(() => now);
  }
  const fire = (e: unknown) => proc.onaudioprocess?.(e);
  const ton = (wert: number) => ({ inputBuffer: { getChannelData: () => new Float32Array(4800).fill(wert) } });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    now = 0;
  });

  it("nimmt auf, bis es still wird, und liefert 16-kHz-PCM", async () => {
    setup(() => Promise.resolve({ getTracks: () => [{ stop }] }));
    expect(Aufnahme.moeglich()).toBe(true);
    const a = new Aufnahme();
    const levels: number[] = [];
    a.onLevel = (l) => levels.push(l);
    a.start();
    await vi.waitFor(() => expect(proc.onaudioprocess).not.toBeNull());
    now = 100;
    fire(ton(0.3));
    now = 600;
    fire(ton(0));
    now = 1500;
    fire(ton(0));
    const ende = await a.fertig;
    // 3 × 4800 Samples bei 48 kHz = 4800 Samples bei 16 kHz = 9600 Bytes
    expect("audio" in ende && atob(ende.audio).length).toBe(9600);
    expect(levels[0]).toBeGreaterThan(0.9);
    expect(stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it("meldet, wenn das Mikrofon nicht erlaubt ist", async () => {
    setup(() => Promise.reject(new Error("NotAllowed")));
    const a = new Aufnahme();
    a.start();
    expect(await a.fertig).toEqual({ fehler: expect.stringContaining("Mikrofon") });
  });

  it("meldet, wenn nichts gesagt wurde", async () => {
    setup(() => Promise.resolve({ getTracks: () => [{ stop }] }));
    const a = new Aufnahme();
    a.start();
    await vi.waitFor(() => expect(proc.onaudioprocess).not.toBeNull());
    now = 8000;
    fire(ton(0));
    expect(await a.fertig).toEqual({ fehler: expect.stringContaining("nichts gehört") });
  });

  it("Fertig ohne Ton und Abbrechen", async () => {
    setup(() => Promise.resolve({ getTracks: () => [{ stop }] }));
    const a = new Aufnahme();
    a.start();
    a.stop();
    expect(await a.fertig).toEqual({ fehler: expect.stringContaining("nichts gehört") });
    const b = new Aufnahme();
    b.start();
    b.abbrechen();
    b.stop();
    expect(await b.fertig).toEqual({ fehler: "" });
  });
});
