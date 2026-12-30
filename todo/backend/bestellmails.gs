/**
 * Google Apps Script: schickt neue Bestellmails an Quarto, damit daraus To-dos werden. Liest nur, ändert nichts.
 * Alle anderen Mails bleiben bei Google. Einrichten: README, Abschnitt „Bestellmails“.
 *
 * appsscript.json (nur Leserecht für Gmail, statt des vollen Zugriffs von GmailApp):
 * {
 *   "timeZone": "Europe/Berlin",
 *   "runtimeVersion": "V8",
 *   "exceptionLogging": "STACKDRIVER",
 *   "dependencies": { "enabledAdvancedServices": [{ "userSymbol": "Gmail", "serviceId": "gmail", "version": "v1" }] },
 *   "oauthScopes": [
 *     "https://www.googleapis.com/auth/gmail.readonly",
 *     "https://www.googleapis.com/auth/script.external_request",
 *     "https://www.googleapis.com/auth/script.scriptapp"
 *   ]
 * }
 */

const ZIEL = "https://quarto.daviddimitrov.de/api/todo/bestellmail";

// Was als Bestellmail gilt. Nur diese Mails verlassen Google.
const SUCHE = [
  "-in:sent -in:drafts -category:promotions {",
  "category:purchases",
  "subject:{bestellung bestellbestätigung auftragsbestätigung versandbestätigung bestelleingang}",
  "from:{klarna riverty ratepay}",
  "(subject:{rechnung zahlungserinnerung versendet versandt verschickt unterwegs order} {bestellung bestellnummer bestellnr auftragsnummer})",
  "}",
].join(" ");

const MAX_ZEICHEN = 12000;
const MAX_VERSUCHE = 5;

/** Läuft stündlich. Merkt sich die Zeit der letzten geschickten Mail und bricht beim ersten Fehler ab. */
function senden() {
  const props = PropertiesService.getScriptProperties();
  const start = Date.now();
  const seit = Number(props.getProperty("ZULETZT"));
  if (!seit) throw new Error("Erst einrichten ausführen");
  const mails = finden(`after:${Math.floor(seit / 1000)}`)
    .map((id) => Gmail.Users.Messages.get("me", id, { format: "full" }))
    .filter((m) => Number(m.internalDate) > seit)
    .sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  for (const m of mails) {
    // Google beendet Skripte nach 6 Minuten, der Rest kommt in der nächsten Stunde
    if (Date.now() - start > 240000) return;
    const status = schicken(m, props.getProperty("SCHLUESSEL"));
    if (status !== 200) {
      // 400 und 502 können an dieser Mail liegen, nach einigen Versuchen geht es ohne sie weiter
      const versuche = Number(props.getProperty("VERSUCHE")) + 1;
      if (![400, 502].includes(status) || versuche < MAX_VERSUCHE) {
        if ([400, 502].includes(status)) props.setProperty("VERSUCHE", String(versuche));
        throw new Error(`Quarto antwortet mit ${status}, neuer Versuch in einer Stunde`);
      }
      console.log(`Übersprungen nach ${versuche} Versuchen: ${kopf(m, "Subject")}`);
    }
    props.setProperties({ ZULETZT: String(m.internalDate), VERSUCHE: "0" });
  }
}

function finden(zeitraum) {
  const ids = [];
  let pageToken;
  do {
    const seite = Gmail.Users.Messages.list("me", { q: `${SUCHE} ${zeitraum}`, maxResults: 100, pageToken });
    ids.push(...(seite.messages || []).map((m) => m.id));
    pageToken = seite.nextPageToken;
  } while (pageToken);
  return ids;
}

function schicken(m, schluessel) {
  const antwort = UrlFetchApp.fetch(ZIEL, {
    method: "post",
    contentType: "application/json",
    headers: { "X-Quarto-Key": schluessel },
    payload: JSON.stringify({
      von: kopf(m, "From"),
      betreff: kopf(m, "Subject"),
      datum: Utilities.formatDate(new Date(Number(m.internalDate)), "Europe/Berlin", "yyyy-MM-dd"),
      text: text(m.payload),
    }),
    muteHttpExceptions: true,
  });
  return antwort.getResponseCode();
}

function kopf(m, name) {
  const h = m.payload.headers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}

/** Text der Mail. Viele Shops schicken als Textteil nur „Im Browser ansehen“, dann zählt der HTML-Teil. */
function text(payload) {
  const teile = { "text/plain": "", "text/html": "" };
  const sammeln = (p) => {
    if (p.mimeType in teile && !p.filename && p.body && p.body.data) teile[p.mimeType] += inhalt(p.body.data);
    (p.parts || []).forEach(sammeln);
  };
  sammeln(payload);
  const plain = teile["text/plain"].trim();
  const html = ohneHtml(teile["text/html"]);
  return (plain.length >= 300 || !html ? plain : html).slice(0, MAX_ZEICHEN) || "(leer)";
}

/** Apps Script liefert den Inhalt je nach Version schon als Bytes oder noch als Base64. */
function inhalt(data) {
  return Utilities.newBlob(typeof data === "string" ? Utilities.base64DecodeWebSafe(data) : data).getDataAsString("UTF-8");
}

function ohneHtml(html) {
  const zeichen = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', euro: "€", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß" };
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(\w+);/g, (ganz, name) => zeichen[name] ?? ganz)
    .replace(/[\s\u200b-\u200f\u034f\u00ad]+/g, " ")
    .trim();
}

/** Von Hand ausführen: erteilt die Erlaubnis und zeigt, welche Mails der letzten 30 Tage gepasst hätten. Schickt nichts. */
function testen() {
  const ids = finden("newer_than:30d");
  console.log(`${ids.length} Bestellmails in den letzten 30 Tagen, nichts geschickt`);
  ids.slice(0, 40).forEach((id) => {
    const m = Gmail.Users.Messages.get("me", id, { format: "metadata", metadataHeaders: ["From", "Subject"] });
    console.log(`${kopf(m, "From")}: ${kopf(m, "Subject")}`);
  });
  if (!PropertiesService.getScriptProperties().getProperty("SCHLUESSEL")) console.log("SCHLUESSEL fehlt in den Skripteigenschaften");
}

/** Von Hand ausführen: startet den stündlichen Lauf. Ältere Mails bleiben außen vor. */
function einrichten() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("SCHLUESSEL")) throw new Error("SCHLUESSEL fehlt in den Skripteigenschaften");
  ausschalten();
  if (!props.getProperty("ZULETZT")) props.setProperty("ZULETZT", String(Date.now()));
  ScriptApp.newTrigger("senden").timeBased().everyHours(1).create();
  console.log("Läuft ab jetzt jede Stunde");
}

function ausschalten() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}
