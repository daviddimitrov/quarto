/** Fachlogik für Geschenke ohne React: Sortierung, Texte, Änderungen an der Liste. */

import { addDays, isoDate, parseIso } from "./dates";
import type { GiftData, GiftIdea, GiftPerson, GiftTermin } from "./types";

/** Noch offene Ideen in der Reihenfolge, in der sie notiert wurden. */
export function openIdeas(p: GiftPerson): GiftIdea[] {
  return p.ideen.filter((i) => !i.verschenkt).sort((a, b) => a.created.localeCompare(b.created));
}

/** Schon Verschenktes, das Neueste zuerst. */
export function givenIdeas(p: GiftPerson): GiftIdea[] {
  return p.ideen.filter((i) => i.verschenkt).sort((a, b) => (b.verschenkt?.datum ?? "").localeCompare(a.verschenkt?.datum ?? ""));
}

/** „Weihnachten · 24. Dez. 2026“ */
export function verschenktText(i: GiftIdea): string {
  return i.verschenkt ? `${i.verschenkt.anlass} · ${i.verschenkt.datum.slice(0, 4)}` : "";
}

/** „3 Ideen · 2 verschenkt“ */
export function personSummary(p: GiftPerson): string {
  const open = openIdeas(p).length;
  const given = p.ideen.length - open;
  const parts = [open === 1 ? "1 Idee" : `${open} Ideen`];
  if (given) parts.push(`${given} verschenkt`);
  return parts.join(" · ");
}

/** Nur der Host ohne www, damit der Link in eine Zeile passt. */
export function linkHost(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Anderen Konten, vor denen eine Person verborgen werden kann (nicht man selbst). */
export function hideOptions(data: GiftData, me: string | null): { id: string; name: string }[] {
  return data.mitglieder.filter((m) => m.id !== me);
}

/** „Vor Judith verborgen“ für die Kopfzeile, leer wenn für alle sichtbar. */
export function hiddenText(p: GiftPerson, data: GiftData): string {
  const names = data.mitglieder.filter((m) => p.hiddenFrom.includes(m.id)).map((m) => m.name);
  return names.length ? `Vor ${names.join(" und ")} verborgen` : "";
}

export function sortPeople(people: GiftPerson[]): GiftPerson[] {
  return [...people].sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
}

export function upsertPerson(data: GiftData, person: GiftPerson): GiftData {
  const old = data.personen.find((p) => p.id === person.id);
  const merged = { ...person, ideen: old?.ideen ?? person.ideen };
  return { ...data, personen: sortPeople([...data.personen.filter((p) => p.id !== person.id), merged]) };
}

export function removePerson(data: GiftData, id: string): GiftData {
  return { ...data, personen: data.personen.filter((p) => p.id !== id) };
}

export function upsertIdea(data: GiftData, personId: string, idea: GiftIdea): GiftData {
  const anlass = idea.verschenkt?.anlass;
  const anlaesse = anlass && !data.anlaesse.some((a) => a.toLowerCase() === anlass.toLowerCase()) ? [...data.anlaesse, anlass] : data.anlaesse;
  return {
    ...data,
    anlaesse,
    personen: data.personen.map((p) => (p.id === personId ? { ...p, ideen: [...p.ideen.filter((i) => i.id !== idea.id), idea] } : p)),
  };
}

export function removeIdea(data: GiftData, personId: string, id: string): GiftData {
  return { ...data, personen: data.personen.map((p) => (p.id === personId ? { ...p, ideen: p.ideen.filter((i) => i.id !== id) } : p)) };
}

/** Vorschlag für den Anlass: Rund um Weihnachten Weihnachten, sonst der zuletzt für diese Person genutzte. */
export function suggestedAnlass(p: GiftPerson, now: Date = new Date()): string {
  if (now.getMonth() === 11 && now.getDate() <= 26) return "Weihnachten";
  return givenIdeas(p)[0]?.verschenkt?.anlass ?? "Geburtstag";
}

/** „24.12.“ oder „Ostern“ */
const BEWEGLICH: Record<string, string> = { ostern: "Ostern", muttertag: "Muttertag" };

export function regelText(regel: string): string {
  if (BEWEGLICH[regel]) return BEWEGLICH[regel];
  const [m, d] = regel.split("-");
  return `${Number(d)}.${Number(m)}.`;
}

const namen = (t: GiftTermin, data: GiftData) => data.personen.filter((p) => t.personen.includes(p.id));

/** „24.12.“ für das nächste Mal, auch bei Ostern und Muttertag */
export function terminTag(t: GiftTermin): string {
  return `${Number(t.naechster.slice(8))}.${Number(t.naechster.slice(5, 7))}.`;
}

/** „Judith, Rosa“ */
export function terminPersonen(t: GiftTermin, data: GiftData): string {
  return (
    namen(t, data)
      .map((p) => p.name)
      .join(", ") || "noch niemand"
  );
}

/** „2 Ideen für Mama“, „Noch keine Idee für Judith und Rosa“ */
export function terminIdeen(t: GiftTermin, data: GiftData): string {
  const people = namen(t, data);
  if (!people.length) return "Noch niemand eingetragen";
  const n = people.reduce((sum, p) => sum + openIdeas(p).length, 0);
  const anzahl = n === 0 ? "Noch keine Idee" : n === 1 ? "1 Idee" : `${n} Ideen`;
  return `${anzahl} für ${new Intl.ListFormat("de").format(people.map((p) => p.name))}`;
}

/** Der nächste Anlass, alle bis 30 Tage nach ihm und der Rest. Erwartet nach Datum sortierte Termine. */
export function terminGruppen([erster, ...danach]: GiftTermin[]): { erster?: GiftTermin; bald: GiftTermin[]; weitere: GiftTermin[] } {
  const bis = erster ? isoDate(addDays(parseIso(erster.naechster), 30)) : "";
  return { erster, bald: danach.filter((t) => t.naechster <= bis), weitere: danach.filter((t) => t.naechster > bis) };
}

export function upsertTermin(data: GiftData, t: GiftTermin): GiftData {
  const termine = [...(data.termine ?? []).filter((x) => x.id !== t.id), t].sort((a, b) => a.naechster.localeCompare(b.naechster));
  return { ...data, termine };
}

export function removeTermin(data: GiftData, id: string): GiftData {
  return { ...data, termine: (data.termine ?? []).filter((x) => x.id !== id) };
}
