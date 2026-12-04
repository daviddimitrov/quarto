# Einkauf

Dritter Bereich von Quarto: Einkaufsliste, Haushalt- und Lebensmittel-Listen, Rezepte (Family Dinner) und Kochansicht.
Der ganze Haushalt teilt sich die Daten, jeder Quarto-Login darf rein.

```
einkauf/
├── backend/src/einkauf/
│   ├── api.py     HTTP API unter /api/einkauf
│   ├── categories.py  Ladenkategorien, Reihenfolge und Stichwort-Schätzung
│   ├── ki.py      fragt den KI-Assistenten (Lambda quarto-assistent) nach Kategorien
│   ├── logic.py   Prüfen der Eingaben, Zusammenfassen der Einkaufsliste, Artikelkatalog
│   └── repo.py    DynamoDB, eine Partition HH#default
└── infra/         CDK (Python), Stack QuartoEinkauf: eigene Tabelle, Lambda, HTTP API
```

## Daten

Eigene Tabelle (Löschschutz, Point-in-Time-Recovery), damit To-Do und Finanzen unberührt bleiben.

| Sortierschlüssel | Inhalt |
|---|---|
| `RECIPE#<id>` | Rezept: Name, Zutaten (Name, Menge, Einheit, `pantry` = „hab ich meist da“) |
| `STAPLE#<id>` | Artikel der Liste Haushalt oder Lebensmittel mit Standardmenge |
| `LINE#<id>` | Zeile der Einkaufsliste, Herkunft `manual`, `staple` oder `meal` |
| `MEAL#<id>` | Aktives Essen (Family Dinner), ein Rezept darf mehrfach aktiv sein |
| `CAT#<hash>` | Ladenkategorie eines Artikelnamens (ID aus dem normalisierten Namen), `source` = `ki` oder `schaetzung` |

## Regeln

- Gleicher Artikel (ohne Groß/klein) und gleiche Einheit werden auf der Liste addiert, die Herkunft steht dabei. g und kg sowie ml und l zählen zusammen und stehen dann in kg bzw. l (nur g bleibt g).
- Essen aktivieren legt seine Zutaten außer Vorräten als Zeilen an. Deaktivieren oder „Gekocht“ entfernt nur die noch nicht gekauften.
- Haushalt/Lebensmittel: abgehakt heißt „steht offen auf der Liste“. Nach dem Kauf ist das Häkchen wieder leer.
- „Einkauf abschließen“ löscht alle abgehakten Zeilen.
- Die Vorschläge beim Tippen kommen aus allen Namen in Rezepten, Listen und Einkaufsliste.
- Die Einkaufsliste ist nach Ladenkategorie gruppiert, in der Reihenfolge eines typischen Supermarkts (Obst & Gemüse zuerst, Tiefkühl zuletzt), darin alphabetisch. Die Kategorien sind fest (`categories.py`). Jeden neuen Artikelnamen ordnet der KI-Assistent einmal zu (Lambda `quarto-assistent`, Claude Haiku über Bedrock, Monatsdeckel 1 $), bis zu 50 Namen pro Anfrage, das Ergebnis wird gemerkt. Antwortet er nicht (noch nicht deployt, Deckel erreicht, Fehler), gilt eine Stichwort-Schätzung und der Container fragt 10 Minuten nicht nach. Von Hand legt niemand Kategorien fest. Offline Hinzugefügtes bekommt die Kategorie aus dem Katalog, sonst bis zum nächsten Stand „Sonstiges“.

## API

Alle Antworten liefern den ganzen Stand (`list`, `staples`, `recipes`, `meals`, `suggestions`, `units`, `categories`).

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/einkauf/state` | Stand laden |
| POST | `/api/einkauf/lines` | freier Artikel `{id?, name, qty?, unit?}` |
| PATCH | `/api/einkauf/lines` | abhaken `{ids, done}` |
| PATCH/DELETE | `/api/einkauf/lines/{id}` | Menge ändern, löschen |
| POST | `/api/einkauf/finish` | Einkauf abschließen, mit `{ids}` nur diese Zeilen |
| POST | `/api/einkauf/staples` | Artikel in Haushalt/Lebensmittel `{list, name, qty?, unit?}` |
| PUT/DELETE | `/api/einkauf/staples/{id}` | ändern, löschen |
| POST | `/api/einkauf/staples/{id}/toggle` | auf die Einkaufsliste setzen oder herunternehmen, mit `{open, line?}` genau diesen Zustand |
| POST | `/api/einkauf/recipes` | Rezept `{name, ingredients}` |
| PUT/DELETE | `/api/einkauf/recipes/{id}` | ändern, löschen |
| POST | `/api/einkauf/meals` | Essen aktivieren `{recipe}` |
| DELETE | `/api/einkauf/meals/{id}` | deaktivieren oder gekocht |
| POST | `/api/einkauf/quick` | Siri-Kurzbefehl, ohne Cognito, siehe unten |

## Siri

„Hey Siri, Einkauf“, dann zum Beispiel „Milch, 2 Liter Hafermilch und Brot“. Der Kurzbefehl schickt
`POST /api/einkauf/quick` mit dem Header `X-Quarto-Key` und `{"text": "…"}`, die Antwort ist Klartext zum Vorlesen
(`backend/src/einkauf/quick.py`).

- Schlüssel: derselbe wie für den To-Do-Kurzbefehl. Die Lambda liest dafür die Profile der To-Do-Tabelle `quarto`
  (nur Lesezugriff, `QUICK_KEY_TABLE`) und vergleicht den SHA-256-Hash. Ohne Cache, ein neuer Schlüssel gilt sofort.
- Aufzählungen mit Komma, „und“ oder „sowie“ werden zu mehreren Artikeln. Füllwörter wie „setz bitte … auf die Liste“
  fallen weg.
- Menge und Einheit vorne: „2 Liter“, „500g“, „zwei Packungen“, „1,5 kg“. Gesprochene Einheiten werden auf die festen
  Einheiten abgebildet. „eine Gurke“ ist einfach „Gurke“.
- Die Schreibweise kommt aus dem Artikelkatalog („milch“ wird „Milch“).
- Steht der Artikel in Haushalt oder Lebensmittel und wurde keine Menge gesagt, wird er dort abgehakt (Standardmenge).
  Steht er schon offen auf der Liste, sagt Siri das.
- „Was steht auf der Liste?“ liest die offenen Artikel vor.
- Drosselung: 1 Anfrage pro Sekunde, kurzzeitig 5.

## Offline

Im Laden ist das Netz oft schlecht. Die App startet dann trotzdem (der Service Worker `web/public/sw.js` hält Seite und
Bundles vor) und zeigt den letzten Stand, der auf dem Gerät liegt. Abhaken, Hinzufügen, Haushalt/Lebensmittel abhaken
und „Einkauf abschließen“ merkt sie sich und schickt sie der Reihe nach, sobald wieder Netz da ist
(`web/src/einkauf/offline.ts`). Doppelt senden schadet nicht: neue Zeilen bringen ihre ID mit, Umschalten gibt das Ziel
vor, Abschließen nennt die Zeilen. Rezepte und Artikel anlegen oder ändern geht nur mit Netz.

## Lokal

```
cd einkauf/backend && pip install -e '.[dev]' && pytest
cd einkauf/infra && pip install -r requirements-dev.txt && pytest
```
