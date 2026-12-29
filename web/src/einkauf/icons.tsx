import type { ReactNode } from "react";

// Je Rezept-Kategorie (DINNER_GROUPS im Backend) ein Logo. Pfade aus Lucide (lucide.dev, ISC-Lizenz),
// „auflauf“, „bowl“, „kartoffel“ und „pfanne“ selbst gezeichnet
const PATHS: Record<string, ReactNode> = {
  auflauf: (
    <>
      <path d="M2 11h20" />
      <path d="m4 11 1 6.6A2 2 0 0 0 7 19.3h10a2 2 0 0 0 2-1.7l1-6.6" />
      <path d="M8 7.5c-1.2-1.5 1.2-2 0-3.5M12 7.5c-1.2-1.5 1.2-2 0-3.5M16 7.5c-1.2-1.5 1.2-2 0-3.5" />
    </>
  ),
  beikost: (
    <>
      <path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5" />
      <path d="M15 12h.01" />
      <path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1" />
      <path d="M9 12h.01" />
    </>
  ),
  bowl: (
    <>
      <path d="M4 12a1 1 0 0 0-.99 1.133A9 9 0 0 0 12 21a9 9 0 0 0 8.99-7.867A1 1 0 0 0 20 12z" />
      <path d="M7 21h10" />
      <path d="M5 12a4 4 0 0 1 8 0" />
      <path d="M12.5 9.5a3.3 3.3 0 0 1 6.3 2.5" />
      <path d="M11 6.5c0-2.3 1.5-3.5 4-3.5 0 2.3-1.5 3.5-4 3.5z" />
    </>
  ),
  brot: (
    <>
      <path d="M12 16H4a2 2 0 1 1 0-4h16a2 2 0 1 1 0 4h-4.25" />
      <path d="M5 12a2 2 0 0 1-2-2 9 7 0 0 1 18 0 2 2 0 0 1-2 2" />
      <path d="M5 16a2 2 0 0 0-2 2 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 2 2 0 0 0-2-2" />
      <path d="m6.67 12 6.13 4.6a2 2 0 0 0 2.8-.4l3.15-4.2" />
    </>
  ),
  curry: (
    <>
      <path d="M2 12h20" />
      <path d="M20 12v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8" />
      <path d="m4 8 16-4" />
      <path d="m8.86 6.78-.45-1.81a2 2 0 0 1 1.45-2.43l1.94-.48a2 2 0 0 1 2.43 1.46l.45 1.8" />
    </>
  ),
  fruehstueck: (
    <>
      <circle cx="11.5" cy="12.5" r="3.5" />
      <path d="M3 8c0-3.5 2.5-6 6.5-6 5 0 4.83 3 7.5 5s5 2 5 6c0 4.5-2.5 6.5-7 6.5-2.5 0-2.5 2.5-6 2.5s-7-2-7-5.5c0-3 1.5-3 1.5-5C3.5 10 3 9 3 8" />
    </>
  ),
  kartoffel: (
    <>
      <path d="M5 11c2.5 2 11.5 2 14 0l-1.6 10H6.6z" />
      <path d="M7 12V5.5h2.5v7M9.5 6V3H12v9.5M12 5h2.5v7.5M14.5 7H17v5" />
    </>
  ),
  kuchen: (
    <>
      <path d="M16 13H3" />
      <path d="M16 17H3" />
      <path d="m7.2 7.9-3.388 2.5A2 2 0 0 0 3 12.01V20a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-8.654c0-2-2.44-6.026-6.44-8.026a1 1 0 0 0-1.082.057L10.4 5.6" />
      <circle cx="9" cy="7" r="2" />
    </>
  ),
  pasta: (
    <>
      <path d="m14 12 4-9" />
      <path d="m22 5-4 7" />
      <path d="M4 12a1 1 0 0 0-.99 1.133A9 9 0 0 0 12 21a9 9 0 0 0 8.99-7.867A1 1 0 0 0 20 12z" />
      <path d="M5 11.95a3.5 3.5 0 1 1 5 0" />
      <path d="M7 21h10" />
    </>
  ),
  pfanne: (
    <>
      <circle cx="9" cy="14" r="7" />
      <circle cx="9" cy="14" r="3" />
      <path d="m14 9 7-6" />
    </>
  ),
  pizza: (
    <>
      <path d="m12 14-1 1" />
      <path d="m13.75 18.25-1.25 1.42" />
      <path d="M17.775 5.654a15.68 15.68 0 0 0-12.121 12.12" />
      <path d="M18.8 9.3a1 1 0 0 0 2.1 7.7" />
      <path d="M21.964 20.732a1 1 0 0 1-1.232 1.232l-18-5a1 1 0 0 1-.695-1.232A19.68 19.68 0 0 1 15.732 2.037a1 1 0 0 1 1.232.695z" />
    </>
  ),
  salat: (
    <>
      <path d="M19.496 12a2.5 2.5 0 0 0 .399-2.214A2 2 0 0 0 20.32 6.5 2 2 0 0 0 19 3a2 2 0 0 0-1.5.68 2 2 0 0 0-3.287.424 2.5 2.5 0 0 0-3.189 2.06A3 3 0 0 0 12 12l4-4" />
      <path d="M4 12a1 1 0 0 0-.99 1.133A9 9 0 0 0 12 21a9 9 0 0 0 8.99-7.867A1 1 0 0 0 20 12z" />
      <path d="M7 21h10" />
      <path d="M9.85 6.907A3.5 3.5 0 0 0 5.05 12" />
    </>
  ),
  suppe: (
    <>
      <path d="M11.248 3c.273.1.808.53.747 1.36-.05.83-.938 1.2-.989 2.02-.06.78.333 1.24.727 1.62" />
      <path d="M16.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.725 1.62" />
      <path d="M19.5 12 22 6" />
      <path d="M4 12a1 1 0 0 0-.99 1.133A9 9 0 0 0 12 21a9 9 0 0 0 8.99-7.867A1 1 0 0 0 20 12z" />
      <path d="M6.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.735 1.62" />
      <path d="M7 21h10" />
    </>
  ),
  sonstiges: (
    <>
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
      <path d="M7 2v20" />
      <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7" />
    </>
  ),
};

/** Logo einer Rezept-Kategorie, nur Schmuck neben dem Namen. */
export function GroupLogo({ id }: { id: string }) {
  return (
    <svg className="group-logo" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[id] ?? PATHS.sonstiges}
    </svg>
  );
}
