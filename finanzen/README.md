# Haushaltsgeld

Monatsabschluss fürs Haushaltsgeld als Web-App. Löst die Google Sheet ab und führt
Schritt für Schritt durch den Abschluss:

1. Budgetüberschüsse eintragen – LIFE/FUN-Ausgaben aus Finanzguru, Bilanz wird berechnet
2. Budgetüberschüsse überweisen – Aufteilung nach Regel (gültig ab Monat); bei Minus wird nichts überwiesen
3. Spareinlagen eintragen – Hohe Kante (Soll = n × Löhne + Sonderposten), Sparziele
4. Verträge aktualisieren – Fixkosten mit Turnus, Warnung bei Vertragsende < 6 Monate
5. Budgets kalkulieren – Grenze = Einkommen − Fixkosten, Kürzungsvarianten wenn drüber
6. Hohe Kante / ETF tauschen – nur wenn das Soll erreicht ist
7. Entgeltbescheinigung speichern – PDF-Upload nach S3
8. Delta Log – Kontostände, Deltas pro Monat, Quartal, Jahr
9. Check Up – Monatsrückblick; zusätzlich Zwischenstand im laufenden Monat

## Aufbau

```
backend/   Python 3.12 Lambda (reine Domain-Logik in haushalt/domain.py, Tests mit moto)
frontend/  React + Vite + TypeScript
infra/     AWS CDK (Python): DynamoDB, S3, Cognito, HTTP API, CloudFront
scripts/   seed.py lädt Stammdaten + Historie in DynamoDB
```

Frontend und API laufen über dieselbe CloudFront-Domain (`/api/*` → HTTP API), Login
über Cognito Hosted UI (PKCE). Selbstregistrierung ist aus; Nutzer legt man per CLI an.

## Pipeline

`.github/workflows/pipeline.yml`, auf jedem Push und PR:

| Job | Gate |
|---|---|
| backend | `ruff check`, `ruff format --check`, `pytest` (Coverage ≥ 85 %) |
| frontend | `eslint`, `tsc`, `vitest` mit Coverage, `vite build` |
| infra | `ruff`, CDK-Stack-Tests, `cdk synth` |
| codeql | Python, TypeScript, Actions (`security-and-quality`) |
| sonar | SonarQube Cloud, wartet auf das Quality Gate |
| deploy | nur `main`, nach allen Gates: `cdk deploy` über OIDC, Smoke-Test |

## Einrichtung (einmalig)

1. **CDK-Bootstrap** im AWS-Account (falls noch nicht geschehen):
   `npx aws-cdk@2 bootstrap aws://<ACCOUNT_ID>/eu-central-1`
2. **Deploy-Rolle für GitHub** anlegen:
   ```
   aws cloudformation deploy --region eu-central-1 \
     --template-file infra/bootstrap/github-oidc.yaml \
     --stack-name haushaltsgeld-github-oidc --capabilities CAPABILITY_NAMED_IAM
   ```
   Existiert der GitHub-OIDC-Provider schon im Account: `--parameter-overrides CreateOidcProvider=false`.
   Die Ausgabe `DeployRoleArn` als Repo-Variable `AWS_DEPLOY_ROLE_ARN` hinterlegen,
   Environment `production` anlegen.
3. **SonarQube Cloud**: Repo auf sonarcloud.io importieren (Organisation `daviddimitrov`),
   „Automatic Analysis“ ausschalten, Token als Secret `SONAR_TOKEN` hinterlegen.
4. **Nutzer anlegen** (nach dem ersten Deploy, `UserPoolId` aus den Stack-Outputs):
   ```
   aws cognito-idp admin-create-user --user-pool-id <POOL_ID> --username <mail>
   ```
5. **Daten übernehmen**: `python scripts/seed.py seed.json --table <TableName>`.
   Die `seed.json` enthält echte Finanzdaten und ist per `.gitignore` ausgeschlossen.

## Lokal

```
cd backend && pip install -e '.[dev]' && pytest
cd frontend && npm ci && npm test && npm run dev   # VITE_API_PROXY=https://<cloudfront-domain>
cd infra && pip install -r requirements-dev.txt && pytest
```
