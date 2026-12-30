# Assistent (KI für Ladenkategorien, Rezept-Import und Monatsrückblick)

Ordnet neue Einkaufsartikel einer Ladenkategorie zu, damit die Einkaufsliste nach Supermarkt-Gängen gruppiert ist,
liest importierte Rezepte (Zutaten einer Rezeptseite, Seitentext oder Foto einer Kochbuchseite, siehe `rezept.py` und
einkauf/README.md) liest Bestellmails für To-Do
und schreibt auf Knopfdruck den Rückblick im Check Up des Finanz-Abschlusses. Mehr macht die KI in
Quarto nicht: Der Assistent mit Tab, Spracheingabe (Amazon Transcribe) und Siri-Kurzbefehl
wurde am 04.12.2026 wieder entfernt, weil die Spracheingabe zu teuer war (mindestens 15 Sekunden Abrechnung pro Aufnahme).

```
assistent/
├── backend/src/assistent/
│   ├── api.py        Lambda-Handler, nur direkter Aufruf {"aktion": "kategorie"}
│   ├── kategorie.py  Prompt, Schema und Prüfung der Zuordnung
│   ├── rueckblick.py Prompt und Schema für den Monatsrückblick (Finanzen)
│   ├── rezept.py     Prompt, Schema und Prüfung für den Rezept-Import
│   ├── bestellung.py Prompt, Schema und Prüfung für Bestellmails (To-Do)
│   ├── claude.py     Aufruf von Claude Haiku (5.5, sonst 4.5) über Amazon Bedrock, Kosten pro Anfrage
│   └── budget.py     harte Monatsgrenze
└── infra/            CDK (Python), Stack QuartoAssistent: Lambda „quarto-assistent“, Zählertabelle
```

## Aufruf

Die Einkauf-Lambda ruft die Funktion `quarto-assistent` direkt auf (lambda:InvokeFunction):

```json
{"aktion": "kategorie", "artikel": ["Hafermilch"], "kategorien": [{"key": "kuehlregal", "label": "Kühlregal"}]}
```

Antwort `{"kategorien": {"Hafermilch": "kuehlregal"}}`, nur übergebene Schlüssel. Bei Fehler, fehlender Freischaltung
oder aufgebrauchtem Budget kommt `{"kategorien": {}}` und Einkauf nimmt seine eigene Schätzung.

Die Finanzen-Lambda ruft sie für den Rückblick im Abschluss-Schritt „Check Up“ auf, nur wenn man dort auf
„Rückblick schreiben lassen“ tippt. Alle Zahlen und Vergleiche (Vormonat, Schnitt, Vertragsänderungen, Vertragsenden)
rechnet Finanzen selbst aus, Claude formuliert daraus nur drei bis fünf Sätze:

```json
{"aktion": "rueckblick", "fakten": {"monat": "November 2026", "ausgaben": {"life": 1500, "life_budget": 1600}, "fixkosten": {}}}
```

Antwort `{"saetze": ["…", "…"]}` oder `{"error": "budget" | "zugang" | "fehler" | "fakten"}`. Finanzen speichert die Sätze
am Monat, erneutes Öffnen kostet also nichts.

Die To-Do-Lambda ruft sie je Bestellmail auf (`{"aktion": "bestellung", "von", "betreff", "datum", "text"}`), Antwort siehe
`bestellung.py`. Der Mailtext wird nicht gespeichert und nicht geloggt.

## Kosten

- Modell: Claude Haiku 5.5 über Amazon Bedrock, `bedrock-runtime` in `eu-central-1` mit dem EU-Inferenzprofil (gerechnet wird nur in EU-Regionen). Gerechnet wird mit 0,11 $ / 0,55 $ pro Million Tokens Ein-/Ausgabe (Haiku-Preis plus 10 % Aufschlag für den regionalen Endpunkt). Sperrt Bedrock Haiku 5.5 für das Konto (neue AWS-Konten haben für die neuesten Modelle ein Kontingent von 0, Meldung „not available for this account“), nimmt die Lambda automatisch Claude Haiku 4.5 (`eu.anthropic.claude-haiku-4-5-20251001-v1:0`, 1,10 $ / 5,50 $). Jeder Artikelname wird nur einmal gefragt, das kostet im Monat Bruchteile eines Cents. Ein Rückblick hat etwa
1.500 Tokens Eingabe und 300 Ausgabe, also rund 0,03 Cent mit Haiku 5.5 (0,3 Cent mit Haiku 4.5).
- Harte Grenze: 1,00 $ im Monat (knapp 1 €), Zähler in der eigenen Tabelle (`pk=BUDGET`, `sk=JJJJ-MM`, Monat nach Berliner Zeit). Danach schätzt Einkauf bis zum Monatsersten selbst. Ändern: `MONTHLY_LIMIT_USD` in `infra/stacks/assistent_stack.py`.

## Einrichtung (einmalig, von Hand)

Kein API-Schlüssel nötig: Die Lambda meldet sich mit ihrer IAM-Rolle bei Bedrock an (`bedrock:InvokeModel` auf die EU-Profile und Modelle).
In der AWS-Konsole unter **Amazon Bedrock → Model access** (Region Frankfurt) den Zugang für Claude freischalten
(Anthropic-Formular zum Anwendungsfall). Für Haiku 5.5 bei neuem Konto in **Service Quotas → Amazon Bedrock** (Frankfurt)
nach „Haiku 5.5“ suchen und für die Cross-Region-Kontingente (Tokens pro Minute) eine Erhöhung beantragen. Bis dahin läuft
Haiku 4.5.

## Lokal

```sh
cd assistent
pip install -e 'backend[dev]' -r infra/requirements-dev.txt
(cd backend && pytest)
(cd infra && pytest -q && npx aws-cdk@2 synth --quiet)   # Synth packt das Anthropic-SDK für arm64 ein
```
