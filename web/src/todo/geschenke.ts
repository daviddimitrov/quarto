/** Fachlogik für Geschenke ohne React: Sortierung, Texte, Änderungen an der Liste. */

import { fmtDate } from "./media";
import type { GiftData, GiftIdea, GiftPerson } from "./types";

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
  return i.verschenkt ? `${i.verschenkt.anlass} · ${fmtDate(i.verschenkt.datum, true)}` : "";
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
