# Assistent

Ein Knopf neben To-Do, Einkauf und Finanzen (Tab-Leiste, auf dem Mac in der Seitenleiste). Man schreibt oder
diktiert einen Satz, z. B. „Milch und Eier auf die Liste, Küche saugen ist erledigt und erinner mich Freitag an
die Steuer“. Der Assistent zeigt, was er tun würde, jede Aktion mit Häkchen. Erst „Ausführen“ ändert etwas.

```
assistent/
├── backend/src/assistent/
│   ├── api.py        HTTP API unter /api/assistent und direkter Aufruf für Ladenkategorien
│   ├── plan.py       Satz + Stand der App -> Antwort und geprüfte Aktionen
│   ├── siri.py       ein Kurzbefehl für alles, führt über die bestehenden Kurzbefehle aus
│   ├── kategorie.py  Ladenkategorie für neue Einkaufsartikel (für die Einkauf-Lambda)
│   ├── claude.py     Aufruf von Claude Haiku (5.5, sonst 4.5) über Amazon Bedrock, Kosten pro Anfrage
│   ├── sprache.py    Spracheingabe: Aufnahme aus der App -> Text mit Amazon Transcribe (Frankfurt)
│   └── budget.py     harte Monatsgrenze
└── infra/            CDK (Python), Stack QuartoAssistent: Lambda „quarto-assistent“, HTTP API, Zählertabelle
```

## Was er kann

| Bereich | Aktionen |
|---|---|
| To-Do | neue einmalige Aufgabe (mit Deadline, Privat/Arbeit), abhaken, auf heute (auch Evergreens), morgen, nächste Woche |
| Einkauf | Artikel auf die Liste (Menge, feste Einheit), abhaken, Artikel aus Haushalt/Lebensmittel auf die Liste, Rezept einplanen |
| Fragen | „Was steht heute an?“, „Was fehlt noch?“ beantwortet er ohne Aktion |

Finanzen bleiben bewusst außen vor: Die App schickt dem Assistenten nichts daraus, und er hat dafür keine Aktionen.

## Ablauf

1. Die App lädt den aktuellen Stand von To-Do und Einkauf und schickt Satz + IDs/Namen an `POST /api/assistent/plan` (Cognito-Login).
2. Die Lambda fragt Claude Haiku 5.5 über Amazon Bedrock (Frankfurt, EU-Inferenzprofil `eu.anthropic.claude-haiku-5-5`) mit fester JSON-Antwort (Structured Outputs) und prüft das Ergebnis: Nur IDs aus dem mitgeschickten Stand, nur bekannte Einheiten, keine Deadline in der Vergangenheit, höchstens 20 Aktionen.
3. Die App zeigt Antwort und Aktionen. Nach „Ausführen“ ruft sie ihre normalen Funktionen auf (Schnelleingabe Einmalig, Abhaken mit Rückgängig, Einkauf-API). Es gelten also dieselben Rechte und dieselbe Logik wie beim Tippen.

## Spracheingabe

Ein Tipp auf den Funken-Knopf hört sofort zu (`web/src/assistent/aufnahme.ts`) und hört nach etwa 1,3 Sekunden Stille
von selbst auf, höchstens nach 25 Sekunden. Die Spracherkennung von Safari geht in Apps auf dem Home-Bildschirm nicht
(WebKit-Bug 225298). Deshalb schickt die App rohes PCM (16 kHz, 16 Bit, mono, Base64) als `audio` an `/plan`, und
`sprache.py` wandelt es mit Amazon Transcribe Streaming (`de-DE`, `transcribe:StartStreamTranscription`) in Text.
Die Antwort enthält dann zusätzlich `text`, das Verstandene. Vibration geht in iOS-Web-Apps nicht, Android summt kurz.

## Siri

Ein dritter, optionaler Kurzbefehl für alles: wie der bisherige To-Do-Kurzbefehl, nur mit der URL
`https://quarto.daviddimitrov.de/api/assistent/quick` (gleicher Schlüssel `X-Quarto-Key`, JSON-Feld `text`).
Claude zerlegt den Satz nur in Befehle für die bestehenden Kurzbefehle von To-Do und Einkauf und formuliert sie
in deren fester Satzform. Ausgeführt wird über deren Endpunkte, Siri liest die Antworten nacheinander vor.
Die beiden bisherigen Kurzbefehle bleiben unverändert und kosten nichts.

## Ladenkategorien für Einkauf

Die Einkauf-Lambda ruft die Funktion `quarto-assistent` direkt auf (lambda:InvokeFunction):

```json
{"aktion": "kategorie", "artikel": ["Hafermilch"], "kategorien": [{"key": "kuehlregal", "label": "Kühlregal"}]}
```

Antwort `{"kategorien": {"Hafermilch": "kuehlregal"}}`, nur übergebene Schlüssel. Bei Fehler, fehlender Freischaltung
oder aufgebrauchtem Budget kommt `{"kategorien": {}}` und Einkauf nimmt seine eigene Schätzung.

## Kosten

- Modell: Claude Haiku 5.5 über Amazon Bedrock, `bedrock-runtime` in `eu-central-1` mit dem EU-Inferenzprofil (gerechnet wird nur in EU-Regionen; der Mantle-Endpunkt kennt Haiku 5.5 in der EU nicht). Gerechnet wird mit 0,11 $ / 0,55 $ pro Million Tokens Ein-/Ausgabe (Haiku-Preis plus 10 % Aufschlag für den regionalen Endpunkt). Sperrt Bedrock Haiku 5.5 für das Konto (neue AWS-Konten haben für die neuesten Modelle ein Kontingent von 0, Meldung „not available for this account“), nimmt die Lambda automatisch Claude Haiku 4.5 (`eu.anthropic.claude-haiku-4-5-20251001-v1:0`, 1,10 $ / 5,50 $, etwa zehnmal so teuer, also eher 0,3 Cent pro Anfrage). Eine Anfrage mit dem Stand der App kostet etwa 0,1 bis 0,3 Cent und steht ganz normal auf der AWS-Rechnung.
- Harte Grenze: 1,00 $ im Monat (knapp 1 €) für App, Siri und Kategorien zusammen, Zähler in der eigenen Tabelle (`pk=BUDGET`, `sk=JJJJ-MM`, Monat nach Berliner Zeit). Danach lehnt der Assistent bis zum Monatsersten ab, der Rest der App läuft normal. Ändern: `MONTHLY_LIMIT_USD` in `infra/stacks/assistent_stack.py`.
- Spracheingabe: Transcribe rechnet pro Sekunde ab, mindestens 15 Sekunden. Gerechnet wird mit 0,03 $ pro Minute, also etwa 0,75 Cent pro Spracheingabe, im selben Deckel.
- Gedrosselt auf 2 Anfragen pro Sekunde (Siri 1). Der bestehende AWS-Budget-Alarm ab 2 € greift zusätzlich.

## Einrichtung (einmalig, von Hand)

Kein API-Schlüssel nötig: Die Lambda meldet sich mit ihrer IAM-Rolle bei Bedrock an (`bedrock:InvokeModel` auf das EU-Profil und das Modell).
Einmal in der AWS-Konsole unter **Amazon Bedrock → Model access** (Region Frankfurt) den Zugang für Claude freischalten
(Anthropic-Formular zum Anwendungsfall). Ohne Freischaltung deployt alles normal, der Assistent sagt dann nur „in Bedrock
noch nicht freigeschaltet“ mit dem Grund von Bedrock in Klammern.

Für Haiku 5.5 bei neuem Konto: in **Service Quotas → Amazon Bedrock** (Frankfurt) nach „Haiku 5.5“ suchen und für die
Cross-Region-Kontingente (Tokens pro Minute) eine Erhöhung auf den AWS-Standardwert beantragen. Bis das durch ist, läuft
der Assistent mit Haiku 4.5.

## Lokal

```sh
cd assistent
pip install -e 'backend[dev]' -r infra/requirements-dev.txt
(cd backend && pytest)
(cd infra && pytest -q && npx aws-cdk@2 synth --quiet)   # Synth packt das Anthropic-SDK für arm64 ein
```
