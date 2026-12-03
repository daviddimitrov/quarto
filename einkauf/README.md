# Einkauf

Dritter Bereich von Quarto: Einkaufsliste, Haushalt- und Lebensmittel-Listen, Rezepte (Family Dinner) und Kochansicht.
Der ganze Haushalt teilt sich die Daten, jeder Quarto-Login darf rein.

```
einkauf/
├── backend/src/einkauf/
│   ├── api.py     HTTP API unter /api/einkauf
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

## Regeln

- Gleicher Artikel (ohne Groß/klein) und gleiche Einheit werden auf der Liste addiert, die Herkunft steht dabei. g und kg sowie ml und l zählen zusammen und stehen dann in kg bzw. l (nur g bleibt g).
- Essen aktivieren legt seine Zutaten außer Vorräten als Zeilen an. Deaktivieren oder „Gekocht“ entfernt nur die noch nicht gekauften.
- Haushalt/Lebensmittel: abgehakt heißt „steht offen auf der Liste“. Nach dem Kauf ist das Häkchen wieder leer.
- „Einkauf abschließen“ löscht alle abgehakten Zeilen.
- Die Vorschläge beim Tippen kommen aus allen Namen in Rezepten, Listen und Einkaufsliste.

## API

Alle Antworten liefern den ganzen Stand (`list`, `staples`, `recipes`, `meals`, `suggestions`, `units`).

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/einkauf/state` | Stand laden |
| POST | `/api/einkauf/lines` | freier Artikel `{name, qty?, unit?}` |
| PATCH | `/api/einkauf/lines` | abhaken `{ids, done}` |
| PATCH/DELETE | `/api/einkauf/lines/{id}` | Menge ändern, löschen |
| POST | `/api/einkauf/finish` | Einkauf abschließen |
| POST | `/api/einkauf/staples` | Artikel in Haushalt/Lebensmittel `{list, name, qty?, unit?}` |
| PUT/DELETE | `/api/einkauf/staples/{id}` | ändern, löschen |
| POST | `/api/einkauf/staples/{id}/toggle` | auf die Einkaufsliste setzen oder herunternehmen |
| POST | `/api/einkauf/recipes` | Rezept `{name, ingredients}` |
| PUT/DELETE | `/api/einkauf/recipes/{id}` | ändern, löschen |
| POST | `/api/einkauf/meals` | Essen aktivieren `{recipe}` |
| DELETE | `/api/einkauf/meals/{id}` | deaktivieren oder gekocht |

## Lokal

```
cd einkauf/backend && pip install -e '.[dev]' && pytest
cd einkauf/infra && pip install -r requirements-dev.txt && pytest
```
