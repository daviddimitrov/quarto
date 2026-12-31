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
│   ├── rezept_import.py  Rezept-Import: Seite laden, schema.org-Rezeptdaten lesen
│   └── repo.py    DynamoDB, eine Partition HH#default
└── infra/         CDK (Python), Stack QuartoEinkauf: eigene Tabelle, Lambda, HTTP API
```

## Daten

Eigene Tabelle (Löschschutz, Point-in-Time-Recovery), damit To-Do und Finanzen unberührt bleiben.

| Sortierschlüssel | Inhalt |
|---|---|
| `RECIPE#<id>` | Rezept: Name, Zutaten (Name, Menge, Einheit), optional `url`, `steps` (Zubereitung) und `portions` |
| `STAPLE#<id>` | Artikel der Liste Haushalt oder Lebensmittel mit Standardmenge |
| `LINE#<id>` | Zeile der Einkaufsliste, Herkunft `manual`, `staple`, `meal` oder `extra` (von Hand erhöht) |
| `MEAL#<id>` | Aktives Essen (Family Dinner), ein Rezept darf mehrfach aktiv sein, optional `portions` (eingeplante Portionen) |
| `STORES#all` | Läden `{id, name}`. Fehlt der Eintrag, gelten dm und Rossmann |
| `ISTORE#<hash>` | Läden eines Artikelnamens in `stores` (ID aus dem normalisierten Namen), ältere Einträge haben einen einzelnen in `store`. Ohne Eintrag hat der Artikel noch keinen Laden |
| `CAT#<hash>` | Ladenkategorie eines Artikelnamens (ID aus dem normalisierten Namen), `source` = `ki` oder `schaetzung` |

## Regeln

- Gleicher Artikel (ohne Groß/klein) und gleiche Einheit werden auf der Liste addiert, Antippen zeigt die Menge je Herkunft. g und kg sowie ml und l zählen zusammen und stehen dann in kg bzw. l (nur g bleibt g). Die Menge steht rechts in Kurzform: „6×“ statt „6 Stück“, bei einem einzelnen Stück nichts.
- Essen aktivieren legt alle seine Zutaten als Zeilen an. Deaktivieren oder „Gekocht“ entfernt nur die noch nicht gekauften.
- Haushalt/Lebensmittel: abgehakt heißt „steht offen auf der Liste“. Nach dem Kauf ist das Häkchen wieder leer.
- „Einkauf abschließen“ löscht alle abgehakten Zeilen.
- Nach Abhaken und Abschließen zeigt ein Hinweis 5 Sekunden lang „Rückgängig“. Abhaken geht sofort raus und wird bei Bedarf zurückgedreht; Abschließen wartet die 5 Sekunden ab (beim Verlassen der Liste oder der App sofort), weil es endgültig löscht.
- Menge anpassen (z. B. nach dem Blick in den Vorrat): Tippen auf eine Zeile öffnet Minus/Plus (50 g, 0,1 kg/l, sonst 1) und das Zahlenfeld, bei 0 wird sie entfernt. Das geht auch bei Sammelzeilen aus Rezepten: die älteste Zeile behält ihre Menge, spätere werden kleiner oder fallen weg, mehr kommt auf die letzte. Die Einheit lässt sich nur bei einer einzelnen Zeile ändern.
- Die Vorschläge beim Tippen kommen aus allen Namen in Rezepten, Listen und Einkaufsliste.
- Die Einkaufsliste ist nach Ladenkategorie gruppiert, in der Reihenfolge eines typischen Supermarkts (Obst & Gemüse zuerst, Tiefkühl zuletzt), darin alphabetisch. Die Kategorien sind fest (`categories.py`). Jeden neuen Artikelnamen ordnet der KI-Assistent einmal zu (Lambda `quarto-assistent`, Claude Haiku über Bedrock, Monatsdeckel 1 $), bis zu 50 Namen pro Anfrage, das Ergebnis wird gemerkt. Antwortet er nicht (noch nicht deployt, Deckel erreicht, Fehler), gilt eine Stichwort-Schätzung und der Container fragt 10 Minuten nicht nach. Von Hand legt niemand Kategorien fest. Offline Hinzugefügtes bekommt die Kategorie aus dem Katalog, sonst bis zum nächsten Stand „Sonstiges“.
- Läden: Ein Artikel kann in mehreren Läden stehen. Einen Standardladen gibt es nicht. Wer einen neuen Artikel anlegt (Einkaufsliste, Haushalt, Lebensmittel, Zutaten), wählt mindestens einen Laden, das prüft nur die App. Artikel ohne Laden (Siri, Bestand, gelöschter Laden) stehen auf der Einkaufsliste ohne Laden-Chip und lassen sich unter „Läden“ Karte für Karte zuordnen. Die Wahl gilt für den Artikelnamen überall. Die Einkaufsliste hat Reiter: „Alle“ zeigt alle Zeilen in einer Liste, darunter je Artikel bis zu zwei Läden als kleine Chips und den Rest als „+2“, der Reiter eines Ladens zeigt nur dessen Zeilen. „Ich bin hier“ zeigt dort zusätzlich, was es im Laden sonst noch gibt. Läden anlegen, umbenennen und löschen geht nur mit Netz, zuordnen auch offline.

## API

Alle Antworten liefern den ganzen Stand (`list`, `staples`, `recipes`, `meals`, `suggestions`, `units`, `categories`, `stores`).

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/einkauf/state` | Stand laden |
| POST | `/api/einkauf/lines` | freier Artikel `{id?, name, qty?, unit?}` |
| PATCH | `/api/einkauf/lines` | abhaken `{ids, done}` |
| PATCH/DELETE | `/api/einkauf/lines/{id}` | Menge ändern, löschen |
| POST | `/api/einkauf/lines/adjust` | Gesamtmenge einer Sammelzeile setzen `{ids, qty, unit}`, `qty` null oder 0 entfernt sie |
| POST | `/api/einkauf/finish` | Einkauf abschließen, mit `{ids}` nur diese Zeilen |
| POST | `/api/einkauf/stores` | Laden anlegen oder umbenennen `{id?, name}` |
| DELETE | `/api/einkauf/stores/{id}` | Laden löschen |
| PUT | `/api/einkauf/item-stores` | Läden je Artikel `{items: [{name, stores}]}`, leer heißt ohne Laden |
| POST | `/api/einkauf/staples` | Artikel in Haushalt/Lebensmittel `{list, name, qty?, unit?}` |
| PUT/DELETE | `/api/einkauf/staples/{id}` | ändern, löschen |
| POST | `/api/einkauf/staples/{id}/toggle` | auf die Einkaufsliste setzen oder herunternehmen, mit `{open, line?}` genau diesen Zustand |
| POST | `/api/einkauf/recipes` | Rezept `{name, ingredients, url?, steps?, portions?}` |
| POST | `/api/einkauf/recipes/import` | Rezept aus `{url}` oder `{bilder}` lesen, nur Vorschau (siehe unten) |
| PUT/DELETE | `/api/einkauf/recipes/{id}` | ändern, löschen |
| POST | `/api/einkauf/meals` | Essen aktivieren `{recipe, portions?}`, Zutaten werden auf `portions` umgerechnet, ohne gilt die Größe des Rezepts |
| DELETE | `/api/einkauf/meals/{id}` | deaktivieren oder gekocht |
| POST | `/api/einkauf/quick` | Siri-Kurzbefehl, ohne Cognito, siehe unten |

## Rezept-Import

Family Dinner → „Alle Essen“ → Plus → „Rezept importieren“: Link einfügen, Rezepttext einfügen oder bis zu 5 Fotos/Screenshots. Die Antwort ist nur eine
Vorschau im Rezept-Editor, gespeichert wird erst mit „Speichern“.

- **Link:** Die Lambda lädt die Seite (nur öffentliche Adressen, auch bei Umleitungen, höchstens 3 MB, 8 s). Hat sie
  schema.org-Rezeptdaten (JSON-LD, z. B. Chefkoch), kommen Name, Zubereitung und Zutatenzeilen ohne KI. Der Assistent
  bringt dann nur die Zutaten in die festen Einheiten und auf die Namen des Artikelkatalogs. Ohne Rezeptdaten bekommt er
  den Seitentext (höchstens 12.000 Zeichen). Ist die KI nicht verfügbar, zerlegt Einkauf die Zutatenzeilen selbst grob.
- **Seite blockt:** Manche Seiten (z. B. rewe.de) lassen keine automatischen Abrufe zu (403). Das umgehen wir nicht.
  Die App öffnet dann das Feld „Rezepttext“; Text oder Screenshots werden gelesen, der Link kommt trotzdem ins Rezept.
- **Foto:** Die App verkleinert auf 1568 px und schickt JPEG, der Assistent liest Name, Zutaten und Schritte.
- Kosten mit Haiku 5.5 etwa 0,05 Cent pro Link und 0,1 Cent pro Foto, mit dem Ersatz Haiku 4.5 etwa zehnmal so viel.
  Alles im gemeinsamen Monatsdeckel von 1 $.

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
Bundles vor) und zeigt den letzten Stand, der auf dem Gerät liegt. Abhaken, Hinzufügen, Mengen anpassen, Haushalt/Lebensmittel
abhaken und „Einkauf abschließen“ merkt sie sich und schickt sie der Reihe nach, sobald wieder Netz da ist
(`web/src/einkauf/offline.ts`). Doppelt senden schadet nicht: neue Zeilen bringen ihre ID mit, Umschalten gibt das Ziel
vor, Mengen werden als Zielmenge gesendet, Abschließen nennt die Zeilen. Rezepte und Artikel anlegen oder ändern geht nur mit Netz.

## Lokal

```
cd einkauf/backend && pip install -e '.[dev]' && pytest
cd einkauf/infra && pip install -r requirements-dev.txt && pytest
```
