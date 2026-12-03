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
│   ├── claude.py     Aufruf von Claude Haiku 5.5 über Amazon Bedrock, Kosten pro Anfrage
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
2. Die Lambda fragt Claude Haiku 5.5 über Amazon Bedrock (Frankfurt) mit fester JSON-Antwort (Structured Outputs) und prüft das Ergebnis: Nur IDs aus dem mitgeschickten Stand, nur bekannte Einheiten, keine Deadline in der Vergangenheit, höchstens 20 Aktionen.
3. Die App zeigt Antwort und Aktionen. Nach „Ausführen“ ruft sie ihre normalen Funktionen auf (Schnelleingabe Einmalig, Abhaken mit Rückgängig, Einkauf-API). Es gelten also dieselben Rechte und dieselbe Logik wie beim Tippen.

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

- Modell: Claude Haiku 5.5 über Amazon Bedrock, regionaler Endpunkt `eu-central-1` (Daten bleiben in Frankfurt), Aufwand `low`. Gerechnet wird mit 0,11 $ / 0,55 $ pro Million Tokens Ein-/Ausgabe (Haiku-Preis plus 10 % Aufschlag für den regionalen Endpunkt). Eine Anfrage mit dem Stand der App kostet etwa 0,1 bis 0,3 Cent und steht ganz normal auf der AWS-Rechnung.
- Harte Grenze: 1,00 $ im Monat (knapp 1 €) für App, Siri und Kategorien zusammen, Zähler in der eigenen Tabelle (`pk=BUDGET`, `sk=JJJJ-MM`, Monat nach Berliner Zeit). Danach lehnt der Assistent bis zum Monatsersten ab, der Rest der App läuft normal. Ändern: `MONTHLY_LIMIT_USD` in `infra/stacks/assistent_stack.py`.
- Gedrosselt auf 2 Anfragen pro Sekunde (Siri 1). Der bestehende AWS-Budget-Alarm ab 2 € greift zusätzlich.

## Einrichtung (einmalig, von Hand)

Kein API-Schlüssel nötig: Die Lambda meldet sich mit ihrer IAM-Rolle bei Bedrock an (`bedrock-mantle:CreateInference`).
Einmal in der AWS-Konsole unter **Amazon Bedrock → Model access** (Region Frankfurt) den Zugang für **Claude Haiku 5.5**
freischalten. Ohne Freischaltung deployt alles normal, der Assistent sagt dann nur „in Bedrock noch nicht freigeschaltet“.

## Lokal

```sh
cd assistent
pip install -e 'backend[dev]' -r infra/requirements-dev.txt
(cd backend && pytest)
(cd infra && pytest -q && npx aws-cdk@2 synth --quiet)   # Synth packt das Anthropic-SDK für arm64 ein
```
