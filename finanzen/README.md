# Haushaltsgeld (Bereich Finanzen)

> Früher das eigene Repo `haushaltsgeld`, jetzt mit Historie Teil des Monorepos `quarto`
> unter `finanzen/`. Stack-Name `Haushaltsgeld` und Ressourcen bleiben unverändert.

Monatsabschluss fürs Haushaltsgeld als Web-App. Löst die Google Sheet ab und führt
Schritt für Schritt durch den Abschluss. Die Seite Abschluss listet alle Monate (neuester oben, erledigt oder offen).
Ein offener Monat öffnet den Wizard mit einer Frage pro Seite, ein erledigter das Ergebnis mit „Bearbeiten“
(alle Antworten sind vorausgefüllt, der Monat bleibt dabei erledigt). Monate aus der alten Google Sheet ohne Schritte zählen als erledigt.

1. Budgetüberschüsse eintragen – LIFE/FUN-Ausgaben aus Finanzguru, Bilanz wird berechnet
2. Budgetüberschüsse überweisen – Aufteilung nach Regel (gültig ab Monat); bei Minus wird nichts überwiesen
3. Spareinlagen eintragen – Hohe Kante (Soll = n × Löhne + Sonderposten), Sparziele
4. Verträge aktualisieren – Fixkosten mit Turnus, Warnung bei Vertragsende < 6 Monate
5. Budgets kalkulieren – Grenze = Einkommen − Fixkosten, Kürzungsvarianten wenn drüber
6. Hohe Kante / ETF tauschen – nur wenn das Soll erreicht ist
7. Entgeltbescheinigung speichern – PDF-Upload nach S3
8. Delta Log – Kontostände, Deltas pro Monat, Quartal, Jahr
9. Check Up – Monatsrückblick; zusätzlich Zwischenstand im laufenden Monat. Den KI-Rückblick zeigt die App nicht mehr
   (David nutzt ihn nicht); die Route `POST /api/months/{month}/rueckblick` ist noch da, wird aber nicht aufgerufen.

## Aufbau

```
backend/   Python 3.12 Lambda (reine Domain-Logik in haushalt/domain.py, Tests mit moto)
infra/     AWS CDK (Python): DynamoDB, S3, Cognito, HTTP API, CloudFront
scripts/   seed.py lädt Stammdaten + Historie in DynamoDB
```

Das Frontend liegt seit Schritt 4 in der gemeinsamen App unter `web/src/finanzen/` (siehe Haupt-README)
und ruft die API unter `/api/finanzen/*` auf. Die alte CloudFront-Domain dieses Stacks liefert
dieselbe App weiter aus, bis die neue Adresse `quarto.daviddimitrov.de` sich bewährt hat.

**Login:** über das Quarto-Konto, also den User Pool aus dem To-Do-Stack. Name und Passwort gehen
direkt an Cognito (`USER_PASSWORD_AUTH`), der Refresh-Token gilt 365 Tage. Pool-ID und Client-ID
liest der Finanz-Stack beim Deploy aus SSM (`/quarto/cognito/user-pool-id`, `/quarto/cognito/web-client-id`).
Die API lässt nur Benutzernamen aus `ALLOWED_USERS` durch (beim Deploy aus der GitHub-Variable
`FINANZEN_USERS`, mehrere mit Komma), alle anderen bekommen 403. Der alte Haushaltsgeld-Pool steht
noch im Stack, wird aber nicht mehr benutzt.

## Anzeige

- Sparziele erscheinen als Ringe (Prozent und Restbetrag, mittig) auf der Übersicht und im Check Up des Abschlusses. Der Kontostand füllt die Ziele eines Kontos der Reihe nach; die Reihenfolge lässt sich in den Einstellungen am Griff ziehen.
- Signalfarbe (über Budget, Hinweise, Abos) ist wie überall in Quarto die Farbe des Bereichs, hier pink.
- Beträge ab 1.000 € stehen standardmäßig kurz da („68,5 k €“). Ein Tipp auf einen Betrag schaltet für alle um, gemerkt pro Gerät
  (`quarto.finanzen.kurz`). Im Abschluss und in den Einstellungen sind Beträge immer genau.

## Sperre mit PIN

Finanzen fragt beim Öffnen und nach jeder Pause über fünf Minuten nach einer vierstelligen PIN (`web/src/finanzen/Pin.tsx`, `lock.ts`). Sie gehört zum Konto und gilt auf allen Geräten; gibt es noch keine, legt man sie beim ersten Öffnen fest. Ändern und Ausschalten geht in Finanzen → Einstellungen → Sperre und braucht die alte PIN.

- Gespeichert ist nur ein Hash mit Salt, Eintrag `PIN#<name>` in der Finanzen-Tabelle (`backend/src/haushalt/pin.py`). Der Server zählt die Fehlversuche.
- Nach fünf falschen Eingaben oder „PIN vergessen?“ gilt die PIN nicht mehr. Eine neue nimmt der Server erst nach einer neuen Anmeldung an: `auth_time` im Token muss nach dem Zurücksetzen liegen.
- Es ist ein Schutz gegen jemanden mit dem entsperrten Handy in der Hand, kein zweiter Login: Die übrigen Finanzen-Routen prüfen nur das Token. Ohne Netz lässt sich Finanzen nicht entsperren.

## Pipeline

Läuft über die gemeinsame Pipeline im Repo-Wurzelverzeichnis (`.github/workflows/pipeline.yml`):
Jobs `Finanzen Backend`, `Web` und `Finanzen Infrastruktur`, dazu CodeQL und
SonarQube Cloud für das ganze Repo. Nach allen Gates deployt `Deploy Finanzen` auf `main`,
wenn sich etwas unter `finanzen/` geändert hat, per OIDC mit der Rolle `quarto-github-deploy`,
danach Smoke-Test (API ohne Token → 401).

## Einrichtung (einmalig)

1. **CDK-Bootstrap** im AWS-Account (falls noch nicht geschehen):
   `npx aws-cdk@2 bootstrap aws://<ACCOUNT_ID>/eu-central-1`
2. **Deploy-Rolle für GitHub:** Seit dem Umzug ins Monorepo deployt die Pipeline mit der Rolle
   `quarto-github-deploy` (siehe Haupt-README). Die alte Rolle aus diesem Schritt wird nicht mehr gebraucht:
   ```
   aws cloudformation deploy --region eu-central-1 \
     --template-file infra/bootstrap/github-oidc.yaml \
     --stack-name haushaltsgeld-github-oidc --capabilities CAPABILITY_NAMED_IAM
   ```
   Existiert der GitHub-OIDC-Provider schon im Account: `--parameter-overrides CreateOidcProvider=false`.
   Die Ausgabe `DeployRoleArn` als Repo-Variable `AWS_DEPLOY_ROLE_ARN` hinterlegen,
   Environment `production` anlegen.
3. **SonarQube Cloud**: läuft über das Projekt `daviddimitrov_quarto` (siehe Haupt-README).
4. **Zugriff:** Benutzername des Quarto-Kontos als Repository-Variable `FINANZEN_USERS` hinterlegen.
5. **Daten übernehmen**: `python scripts/seed.py seed.json --table <TableName>`.
   Die `seed.json` enthält echte Finanzdaten und ist per `.gitignore` ausgeschlossen.

## Lokal

```
cd backend && pip install -e '.[dev]' && pytest
cd frontend && npm ci && npm test && npm run dev   # VITE_API_PROXY=https://<cloudfront-domain>
cd infra && pip install -r requirements-dev.txt && pytest
```
