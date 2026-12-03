/**
 * Spracheingabe für den Assistenten: nimmt über das Mikrofon auf und hört von selbst auf, wenn nicht mehr
 * gesprochen wird. Heraus kommt rohes PCM (16 kHz, 16 Bit, mono) als Base64, das der Server mit Amazon
 * Transcribe in Text wandelt. Die Spracherkennung von Safari geht in Apps auf dem Home-Bildschirm nicht
 * (WebKit-Bug 225298), deshalb dieser Weg.
 */

export const RATE = 16_000;
/** Lauter als das gilt als Sprechen (RMS, 0 bis 1). */
const SPEECH = 0.02;
/** So lange still nach dem Sprechen, dann ist Schluss. */
const PAUSE_MS = 1300;
/** So lange warten, ob überhaupt jemand spricht. */
const WAIT_MS = 7000;
export const MAX_MS = 25_000;

/** Wandelt Samples einer beliebigen Rate in 16-Bit-PCM mit 16 kHz (Mittelwert je Zielsample). */
export function toPcm16(input: Float32Array, inRate: number): Int16Array {
  const ratio = inRate / RATE;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

export function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Entscheidet nach jedem Stück Ton, ob die Aufnahme weiterläuft. Ohne Uhr, damit testbar. */
export class Stille {
  private gesprochen = false;
  private letzteStimme = 0;

  constructor(private readonly start: number) {}

  /** `stimme`: ob das Stück laut genug war. Gibt den Grund zum Aufhören zurück oder null. */
  weiter(jetzt: number, stimme: boolean): "fertig" | "nichts" | "lang" | null {
    if (stimme) {
      this.gesprochen = true;
      this.letzteStimme = jetzt;
    }
    if (jetzt - this.start >= MAX_MS) return this.gesprochen ? "lang" : "nichts";
    if (!this.gesprochen) return jetzt - this.start >= WAIT_MS ? "nichts" : null;
    return jetzt - this.letzteStimme >= PAUSE_MS ? "fertig" : null;
  }

  get hatGesprochen() {
    return this.gesprochen;
  }
}

/** AudioContext, auf älteren iPhones noch mit Präfix. */
function audioContext(): typeof AudioContext | undefined {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext;
}

export type Ende = { audio: string } | { fehler: string };

/**
 * Eine Aufnahme. `start()` muss direkt im Tipp aufgerufen werden, sonst bleibt der Ton auf dem iPhone stumm.
 * `onLevel` bekommt laufend die Lautstärke (0 bis 1) für die Animation, `fertig` löst einmal auf.
 */
export class Aufnahme {
  readonly fertig: Promise<Ende>;
  private resolve!: (e: Ende) => void;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private stuecke: Float32Array[] = [];
  private stille: Stille | null = null;
  private zu = false;
  onLevel: (level: number) => void = () => {};

  constructor() {
    this.fertig = new Promise((r) => (this.resolve = r));
  }

  static moeglich(): boolean {
    return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!audioContext();
  }

  start() {
    const Ctx = audioContext();
    if (!Ctx) {
      this.ende({ fehler: "Spracheingabe geht hier nicht. Tipp es bitte ein." });
      return;
    }
    // Im Tipp anlegen, sonst startet iOS den Ton nicht
    this.ctx = new Ctx();
    void this.ctx.resume();
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      .then((stream) => this.verbinden(stream))
      .catch(() => this.ende({ fehler: "Ich darf das Mikrofon nicht nutzen. Erlaube es in den Einstellungen oder tipp es ein." }));
  }

  private verbinden(stream: MediaStream) {
    if (this.zu || !this.ctx) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    const ctx = this.ctx;
    const quelle = ctx.createMediaStreamSource(stream);
    // ScriptProcessor ist alt, läuft aber überall, auch in iOS-Web-Apps, ohne eigene Worklet-Datei
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    this.stille = new Stille(performance.now());
    proc.onaudioprocess = (e) => {
      if (this.zu) return;
      const daten = new Float32Array(e.inputBuffer.getChannelData(0));
      this.stuecke.push(daten);
      const level = rms(daten);
      this.onLevel(Math.min(1, level * 8));
      const grund = this.stille?.weiter(performance.now(), level > SPEECH);
      if (grund === "nichts") this.ende({ fehler: "Ich habe nichts gehört. Sag es noch mal oder tipp es ein." });
      else if (grund) this.stop();
    };
    quelle.connect(proc);
    // Ohne Verbindung zum Ausgang ruft Safari onaudioprocess nicht auf; der Ausgang bleibt still
    proc.connect(ctx.destination);
  }

  /** Jetzt aufhören und senden (Tipp auf „Fertig“). */
  stop() {
    if (this.zu) return;
    if (!this.stille?.hatGesprochen && this.stuecke.length < 4) {
      this.ende({ fehler: "Ich habe nichts gehört. Sag es noch mal oder tipp es ein." });
      return;
    }
    const laenge = this.stuecke.reduce((n, s) => n + s.length, 0);
    const alles = new Float32Array(laenge);
    let pos = 0;
    for (const s of this.stuecke) {
      alles.set(s, pos);
      pos += s.length;
    }
    const pcm = toPcm16(alles, this.ctx?.sampleRate ?? 48_000);
    this.ende({ audio: base64(new Uint8Array(pcm.buffer)) });
  }

  /** Abbrechen ohne Ergebnis, z. B. beim Schließen. */
  abbrechen() {
    this.ende({ fehler: "" });
  }

  private ende(e: Ende) {
    if (this.zu) return;
    this.zu = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => {});
    this.onLevel(0);
    this.resolve(e);
  }
}
