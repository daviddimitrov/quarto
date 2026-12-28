/**
 * Google Apps Script für „Morgen planen“: gibt die Termine eines Zeitraums als JSON aus, ändert nichts.
 * Läuft unter dem eigenen Google-Konto und sieht damit auch Kalender, die andere freigegeben haben.
 * Einrichten: README, Abschnitt „Google-Kalender“. Echte Kalendernamen nur in Google eintragen, nicht hier im Repo.
 */

// Kalender mit Namen (wie in Google Kalender) oder ID. Rechts steht, was in Quarto klein am Termin erscheint.
const KALENDER = {
  "Mein Kalender": "",
  "Zweiter Kalender": "Judith",
};

function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify(lesen(new Date(e.parameter.von), new Date(e.parameter.bis)))).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function lesen(von, bis) {
  const alle = CalendarApp.getAllCalendars();
  const tag = (d) => Utilities.formatDate(d, Session.getScriptTimeZone(), "yyyy-MM-dd");
  const events = [];
  const fehlt = [];
  for (const [name, wer] of Object.entries(KALENDER)) {
    // getAllCalendars lässt manche freigegebenen Kalender aus, über die ID sind sie trotzdem lesbar
    const kalender = alle.find((k) => k.getName() === name || k.getId() === name) || (name.includes("@") && CalendarApp.getCalendarById(name));
    if (!kalender) {
      fehlt.push(name);
      continue;
    }
    for (const t of kalender.getEvents(von, bis)) {
      if (t.getMyStatus() === CalendarApp.GuestStatus.NO || t.getEventType() === CalendarApp.EventType.WORKING_LOCATION) continue;
      const ganztag = t.isAllDayEvent();
      events.push({
        uid: t.getId(),
        name: t.getTitle(),
        wer,
        ganztag,
        start: ganztag ? tag(t.getAllDayStartDate()) : t.getStartTime().toISOString(),
        ende: ganztag ? tag(t.getAllDayEndDate()) : t.getEndTime().toISOString(),
      });
    }
  }
  return { events, fehlt };
}

/** Einmal von Hand ausführen: erteilt die Erlaubnis und zeigt im Protokoll, ob alles gefunden wird. */
function testen() {
  const { events, fehlt } = lesen(new Date(), new Date(Date.now() + 7 * 86400000));
  console.log(fehlt.length ? `Nicht gefunden: ${fehlt.join(", ")}` : "Alle Kalender gefunden");
  console.log(`Vorhandene Kalender: ${CalendarApp.getAllCalendars().map((k) => k.getName()).join(", ")}`);
  console.log(`Termine in den nächsten 7 Tagen: ${events.map((t) => t.name).join(", ")}`);
}
