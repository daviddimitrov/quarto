# Quarto

Quarto ist meine persönliche To-do-App und der einzige Ort für alle Aufgaben: Haushalt, Arbeit, Einmaliges und Kleinigkeiten, die immer wieder anfallen. Sie ersetzt Telegram-Bot, Microsoft To-Do und die alte Postgres-Version von Quarto.

> **Monorepo:** Quarto ist die eine App für den Alltag mit den Bereichen To-Do, Finanzen und Einkauf, erreichbar unter https://quarto.daviddimitrov.de. Die React-App liegt unter [`web/`](#gemeinsame-app-web), das To-Do-Backend unter `todo/backend/`, Finanzen unter [`finanzen/`](finanzen/README.md) (früher Repo `haushaltsgeld`) und Einkauf unter [`einkauf/`](einkauf/README.md). Die alte To-Do-App auf GitHub Pages (`todo/frontend/`) ist abgebaut. Dieses README beschreibt vor allem den Bereich To-Do.

Die Leitidee kommt vom Vorgänger „Eleven Minutes“: Jeden Tag stellt Quarto eine kleine Liste privater Aufgaben zusammen, die in ein festes Zeitbudget passt. Wer jeden Tag ein paar Minuten investiert, hält den Haushalt sauber, ohne jemals einen Putzmarathon zu brauchen. Dazu kommen die Arbeitsaufgaben, Evergreens, die man mit einem Tipp auf den Tag holt, und eine Liste einmaliger Aufgaben mit optionaler Deadline.

Anforderungen, an denen sich alle Entscheidungen messen:

- **Schnelle Eingabe:** Einmalige To-dos sind mit einer Zeile Text angelegt, Evergreens mit einem Tipp, ohne Dialog.
- **Schnell in der Bedienung:** Optimistic UI, die App reagiert sofort und synchronisiert im Hintergrund.
- **Läuft auf iPhone und Mac:** als PWA auf dem Homescreen und als Dock-App.
- **Kostet unter 1 € im Monat:** komplett serverless, alles im AWS Free Tier oder Cent-Bereich.
- **Ein Nutzer:** Mehrbenutzerfähigkeit ist technisch vorhanden, aber kein Ziel.

## Inhalt

1. [Überblick](#überblick)
2. [Repository](#repository)
3. [Infrastruktur](#infrastruktur)
4. [Authentifizierung](#authentifizierung)
5. [Datenbank](#datenbank)
6. [API](#api)
7. [Fachlogik](#fachlogik)
8. [Collector](#collector)
9. [Frontend](#frontend)
10. [Bedienung](#bedienung)
11. [Entwicklung und Deployment](#entwicklung-und-deployment)
12. [Kosten](#kosten)
13. [Bekannte Grenzen und Ideen](#bekannte-grenzen-und-ideen)

## Überblick

```
iPhone (PWA) / Mac (Dock-App)
        │
        │  HTTPS, statische Dateien
        ▼
CloudFront ── quarto.daviddimitrov.de, React-App aus web/ (S3)
        │
        │  /api/todo/*, fetch mit Cognito-ID-Token
        ▼
API Gateway HTTP API ── JWT-Authorizer (Cognito)
        │
        ▼
Lambda ApiFn (api.py) ────────────► DynamoDB Tabelle „quarto“
                                          ▲
Scheduler, täglich 03:00 Berlin          │
        │                                 │
        ▼                                 │
Lambda CollectFn (collect_today.py) ──────┤
                                          │
EventBridge Scheduler, alle 15 min       │
        │                                 │
        ▼                                 │
Lambda PushFn (push.py) ──────────────────┘
        │
        ▼
Apple / Google Push-Dienst ──► Service Worker (sw.js) ──► Mitteilung
```

- **Frontend:** React-App in `web/`, ausgeliefert über CloudFront (Stack `QuartoWeb`), siehe [Gemeinsame App](#gemeinsame-app-web).
- **Backend:** AWS CDK Stack in eu-central-1 mit HTTP API, zwei Python-Lambdas, einer DynamoDB-Tabelle und einem Cognito User Pool.
- **Nachtlauf:** Der Collector stellt jede Nacht die Heute-Liste neu zusammen, und berechnet das Budget. Per Evergreen angelegte To-dos bleiben stehen, bis sie erledigt sind.
- **Tagesgrenze 2 Uhr:** Bis 2 Uhr nachts gilt noch der Vortag. Wer um 0:30 die Zahnseide abhakt, erledigt sie für den Vortag: Sie zählt dort, und die nächste Fälligkeit wird ab dem Vortag berechnet. Backend (`api.today()`, Collector) und Frontend (Datum oben, „morgen“/„-1d“) nutzen dieselbe Grenze.
- **Nacht-Modus:** Von 2 bis 5 Uhr zeigt die ganze App in allen Bereichen und für alle Konten nur Mond, Sterne „Gute Nacht“, die Restzeit bis 5 Uhr und unten das Logo, ein Tipp schickt eine Lichtwelle durch die Ringe (`Nacht.tsx`, eingebunden in `Shell.tsx`), ohne Kopfzeile und Tab-Leiste. Um 2 Uhr beginnt der neue Tag, die Heute-Liste füllt aber erst der Nachtlauf um 3 Uhr, und ein Haken würde schon für den neuen Tag zählen. Die Seite dahinter ist nur ausgeblendet, Angefangenes steht um 5 Uhr wieder da. Die Anmeldung bleibt erreichbar.
- **Hochformat:** Android hält die installierte App über `orientation` im Manifest hochkant. iOS kann das bei Web-Apps nicht, dort verdeckt quer ein Hinweis die App (`.quer` in `index.html` und `neon.css`).
- **Benachrichtigungen:** `push.py` schickt per Web Push kurze Mitteilungen, für To-Do morgens die Zahl der wichtigen To-dos und abends, was noch offen ist.

## Repository

```
quarto/
├── README.md                     diese Datei
├── .github/workflows/pipeline.yml  Quality Gates und Deploy für alle Bereiche
├── finanzen/                     früheres Repo haushaltsgeld, siehe finanzen/README.md
├── einkauf/                      Einkaufsliste, Rezepte, Family Dinner, siehe einkauf/README.md
├── assistent/                    KI (Claude Haiku über Bedrock) ordnet Einkaufsartikel Ladenkategorien zu, siehe assistent/README.md
├── web/                          gemeinsame React-App (Vite, TypeScript): To-Do, Finanzen, Einkauf
├── web-infra/                    CDK (Python), Stack QuartoWeb: CloudFront, Zertifikat, DNS
└── todo/
    └── backend/
        ├── bin/eleven-minutes.ts CDK-App, instanziiert den Stack
        ├── lib/eleven-minutes-stack.ts  gesamte Infrastruktur
        ├── assets/python/_lambda/v2/
        │   ├── api.py            REST-API
        │   └── collect_today.py  Collector (Nachtlauf und manuell)
        ├── cdk.json, package.json, tsconfig.json
        └── .venv/                lokale Python-Umgebung mit boto3 (nicht im Git)
```

Das Backend stammt aus dem früheren Repo `eleven-minutes`. Es wurde per Subtree nach `backend/` übernommen (heute `todo/backend/`), das alte Repo ist auf GitHub archiviert. Daher heißen Stack und CDK-Dateien noch `ElevenMinutesStack` bzw. `eleven-minutes-*`. Ein Umbenennen würde den Stack in CloudFormation neu anlegen und lohnt sich nicht.

## Infrastruktur

Alles steht in `todo/backend/lib/eleven-minutes-stack.ts`. Der Stack läuft in eu-central-1 (Frankfurt).

### DynamoDB

- Tabelle `quarto`, `TableV2`
- Partition Key `PK` (String), Sort Key `SK` (String)
- On-Demand-Abrechnung, also keine Kosten ohne Zugriffe
- `RemovalPolicy.RETAIN`: Die Tabelle bleibt erhalten, auch wenn der Stack gelöscht wird
- Löschschutz und Point-in-Time-Recovery (Wiederherstellung bis 35 Tage zurück) sind an

### Lambdas

Beide Funktionen nutzen denselben Code-Ordner `assets/python/_lambda/v2`, Python 3.13 auf ARM64 (Graviton, günstiger als x86). Die Umgebungsvariable `TABLE_NAME` zeigt auf die Tabelle.

| Funktion | Handler | Speicher | Timeout | Zweck |
|---|---|---|---|---|
| ApiFn | `api.lambda_handler` | 512 MB | 10 s | alle API-Routen |
| CollectFn | `collect_today.lambda_handler` | 256 MB | 60 s | Nachtlauf |
| PushFn | `push.lambda_handler` | 256 MB | 60 s | Benachrichtigungen |
| MediaFn | `media.scheduled_handler` | 256 MB | 5 min | Kino & TV: tägliche Starts, freitags TMDB-Abgleich |
| AlertFn | `push.alert_handler` | 256 MB | 30 s | Kostenwarnung von AWS Budgets als Mitteilung |

Die Logs aller Funktionen werden nach einem Monat gelöscht (`logRetention`), damit CloudWatch-Speicher nicht über die Jahre wächst.

Alle drei bekommen den Layer `CryptoLayer` mit der Bibliothek `cryptography` für Web Push (`assets/python/layer/requirements.txt`). CDK baut ihn beim Deploy lokal per `python3 -m pip install --platform manylinux2014_aarch64 --only-binary=:all:`, Docker ist dafür nicht nötig. Nur wenn das lokale pip scheitert, fällt CDK auf Docker zurück.

`api.py` importiert `collect_for_user` aus `collect_today.py`, damit die API den Collector auch manuell auslösen kann.

### API Gateway

- HTTP API (v2), günstiger und schneller als REST API
- Kein CORS: Die App ruft die API über CloudFront unter derselben Adresse auf (`/api/todo/*`)
- Jede Route hängt am `HttpJwtAuthorizer`, ohne gültiges Cognito-Token kommt nichts durch
- Alle Routen zeigen auf dieselbe Lambda-Integration, `api.py` verteilt anhand von `event.routeKey`
- Drosselung auf der Stage: 20 Anfragen pro Sekunde, kurzzeitig 50. `POST /quick` (Siri, ohne Cognito) nur 1 pro Sekunde, kurzzeitig 5. Mehr kommt mit einem Nutzer nie zusammen, Missbrauch kann so keine Kosten treiben. Finanzen und Einkauf haben dieselbe Grenze von 20/50.

### EventBridge Scheduler

Schedule `NightlyCollectSchedule` mit `cron(0 3 * * ? *)` in `Europe/Berlin`, also täglich um 3 Uhr deutscher Zeit, eine Stunde nach der Tagesgrenze, im Sommer wie im Winter. Ziel ist `CollectFn` ohne Pfadparameter, also für alle Nutzer und im Nachtmodus. Früher lief der Nachtlauf als EventBridge-Regel in UTC und wanderte mit der Sommerzeit.

Schedule `MorningPush` (der Name stammt noch aus der Zeit mit nur einer Uhrzeit) mit `cron(0/15 * * * ? *)` in der Zeitzone `Europe/Berlin`. `push.py` prüft bei jedem Lauf, welche Nutzer für diese Viertelstunde eine Benachrichtigung eingestellt haben. Die Uhrzeiten gelten also immer in deutscher Zeit, auch über die Zeitumstellung hinweg. Ziel ist `PushFn`, der Scheduler ruft sie über die Rolle `MorningPushRole` auf.

Schedule `MediaDaily` mit `cron(0 9 * * ? *)` in `Europe/Berlin` ruft täglich um 9 Uhr `MediaFn` auf, über dieselbe Rolle.

### Kostenwarnung

Das Budget `quarto-monat` (AWS Budgets) liegt bei 2 $ im Monat, etwa 2 €; Budgets rechnet nur in Dollar. Sobald die Prognose oder die echten Kosten des Monats darüber liegen, meldet Budgets an das SNS-Topic `CostAlerts`. Die Lambda `AlertFn` schickt daraus eine Mitteilung an alle Geräte der Nutzer in `ALERT_USERS`. Der Deploy setzt dafür dieselben Namen wie `FINANZEN_USERS`, eine Mail-Adresse ist nicht nötig. Voraussetzung ist, dass auf dem Gerät Mitteilungen in den Einstellungen aktiviert sind. Budgets prüft die Kosten mehrmals am Tag, nicht in Echtzeit.

### SSM Parameter Store

`/quarto/vapid` ist ein SecureString mit den VAPID-Schlüsseln für Web Push als JSON `{"publicKey", "privateKey"}`. Er wird nicht von CDK angelegt, sondern einmalig von Hand, damit der private Schlüssel nie im Repo oder im CloudFormation-Template landet:

```sh
aws ssm put-parameter --name /quarto/vapid --type SecureString --region eu-central-1 \
  --value "$(npx -y web-push generate-vapid-keys --json)"
```

`ApiFn` und `PushFn` dürfen ihn lesen. Ein neuer Schlüssel macht alle bestehenden Abos ungültig, dann muss jedes Gerät Push neu aktivieren.

### TMDB

Kino & TV braucht den API-Lesezugriffs-Token von themoviedb.org (Einstellungen → API → „API Read Access Token“). Er liegt als Secret `TMDB_TOKEN` in GitHub (Settings → Secrets and variables → Actions). Der Backend-Workflow gibt ihn beim Deploy als Umgebungsvariable `TMDB_TOKEN` an `ApiFn` und `PushFn` weiter.

Der Token steht damit im Klartext in der Lambda-Konfiguration und im CloudFormation-Template, sichtbar für jeden mit Zugriff auf das AWS-Konto. Für einen kostenlosen, rein lesenden Token ist das vertretbar, für die VAPID-Schlüssel wäre es das nicht.

Wichtig beim lokalen Deploy: vorher `export TMDB_TOKEN=…` setzen, sonst wird die Variable leer deployt. Dann fällt `media.py` auf den SecureString `/quarto/tmdb` in SSM zurück, falls es ihn gibt, und ohne ihn funktioniert die Suche nicht. Der saubere Weg ist, nur noch über den Workflow zu deployen.

### Google-Kalender

„Morgen planen“ zeigt Termine aus Google-Kalendern, nur lesend (`kalender.py`). Sie kommen von einem kleinen Apps Script im eigenen Google-Konto ([`google-kalender.gs`](todo/backend/google-kalender.gs)). Es sieht alles, was das Konto sieht, auch Kalender, die andere freigegeben haben. Einrichten:

1. Auf script.google.com ein neues Projekt anlegen, den Inhalt von `google-kalender.gs` einfügen und oben unter `KALENDER` die eigenen Kalendernamen eintragen. Die echten Namen gehören nicht ins Repo.
2. Funktion `testen` ausführen und den Zugriff erlauben. Das Protokoll zeigt, ob alle Kalender gefunden werden.
3. Bereitstellen → Neue Bereitstellung → Web-App, ausführen als „Ich“, Zugriff „Jeder“.
4. Die Adresse (`https://script.google.com/macros/s/…/exec`) als SecureString `/quarto/google-kalender` in SSM (eu-central-1) speichern.

Wer die Adresse kennt, kann die Termine lesen, deshalb steht sie nur in SSM. Ist sie doch bekannt geworden: Bereitstellung in Apps Script archivieren, neu anlegen, Parameter ändern. Fehlt der Parameter, zeigt die App keine Termine. Abgefragt wird nur für das Hauptkonto (`HAUSHALT_USER`), gespeichert wird nichts.

### Bestellmails

Aus Bestellmails werden To-dos (`bestellungen.py`). Quarto hat keinen Zugang zum Postfach: Ein Apps Script im eigenen Google-Konto ([`bestellmails.gs`](todo/backend/bestellmails.gs)) sucht stündlich mit reinem Leserecht nach neuen Bestellmails und schickt nur diese an `POST /bestellmail`. Claude Haiku (`quarto-assistent`) liest Shop, Nummer, Betrag und Fristen heraus. Nur die werden gespeichert, die Mail nicht. Mails von vor der Einrichtung bleiben außen vor.

- **Bezahlen:** Ist etwas selbst zu bezahlen, steht „Shop bezahlen (Betrag)“ am nächsten Tag auf Heute, mit Zahlungsziel als Deadline (ohne Angabe 14 Tage), bis es abgehakt ist.
- **Behalten oder zurück?** 5 Tage nach der Versandmail (ohne Versandmail 10 Tage nach der Bestellung) fragt eine Karte oben auf Heute. „Etwas zurück“ legt „Shop zurückschicken“ an und nennt ein offenes Bezahl-To-do „(minus Rückgabe)“. Ohne Antwort verschwindet die Frage nach der Frist.
- **Frist:** aus der Mail, sonst 14 Tage ab Versand, angezeigt als „ca.“.
- „Nicht heute“ schiebt diese To-dos nur auf den nächsten Tag. Eine Storno-Mail löscht Bestellung und To-dos.

Einrichten:

1. Schlüssel anlegen: `KEY=$(openssl rand -hex 24); aws ssm put-parameter --region eu-central-1 --name /quarto/bestellmail --type SecureString --value "$KEY"; echo $KEY`
2. Auf script.google.com ein neues, eigenes Projekt anlegen und `bestellmails.gs` einfügen. Unter Projekteinstellungen „appsscript.json im Editor anzeigen“ einschalten und dort den Block aus dem Kopf der Datei einfügen.
3. Unter Projekteinstellungen → Skripteigenschaften `SCHLUESSEL` mit dem Wert aus Schritt 1 anlegen.
4. `testen` ausführen: listet die Betreffzeilen, die das Skript in den letzten 30 Tagen geschickt hätte, schickt aber nichts.
5. `einrichten` ausführen: startet den stündlichen Lauf ab jetzt. `ausschalten` beendet ihn.

Ist der Schlüssel bekannt geworden: Parameter mit `--overwrite` und Skripteigenschaft ändern.

### Cognito

- User Pool `quarto`, Selbstregistrierung aus, Login nur per Benutzername, Groß- und Kleinschreibung egal
- Passwort mindestens 10 Zeichen, keine Wiederherstellung per Mail oder SMS
- App-Client `QuartoWeb` ohne Secret, Flow `USER_PASSWORD_AUTH`
- ID- und Access-Token gelten 1 Stunde, Refresh-Token 365 Tage
- Zwei-Faktor für alle Pflicht (`MfaConfiguration: ON`), nur per Authenticator-App (TOTP), kein SMS. Zwischen Passwort und Code bzw. zum Einrichten bleiben 15 Minuten (`authSessionValidity`).
- `RETAIN`, der Pool überlebt ein Löschen des Stacks

### Outputs

Nach `cdk deploy` gibt der Stack `ApiUrl`, `UserPoolId` und `UserPoolClientId` aus. Die Werte landen in `cdk-outputs.json` (nicht im Git). Die App liest die Client-ID zur Laufzeit aus `config.json`, die der Stack `QuartoWeb` aus SSM schreibt.

## Authentifizierung

### Login

1. Die Login-Seite der App (`web/src/Login.tsx`, `web/src/auth.ts`) schickt Name und Passwort direkt an Cognito (`InitiateAuth` mit `USER_PASSWORD_AUTH`). Ein eigenes Backend für den Login gibt es nicht.
2. Cognito liefert Access-, ID- und Refresh-Token. Sie landen zusammen mit der Ablaufzeit im `localStorage` unter `quarto.auth`.
3. Danach fragt To-Do `GET /user?user_name=…` ab und merkt sich die interne Nutzer-ID unter `quarto.todo.user`.

### Token im Alltag

- Jeder Aufruf an die To-Do-API bekommt `Authorization: Bearer <ID-Token>`, Finanzen und Einkauf das Access-Token. Aufrufe an Cognito selbst bekommen den Header nicht.
- Läuft das Token in weniger als 5 Minuten ab, erneuert die App es beim Start und wenn sie aus dem Hintergrund zurückkommt (`REFRESH_TOKEN_AUTH`).
- Antwortet die API mit 401, wird einmal erneuert und neu geladen, höchstens einmal pro Minute, damit keine Schleife entsteht.
- Lehnt Cognito den Refresh-Token ab (HTTP 400), wird ausgeloggt. Bei Netzfehlern nicht, damit ein Funkloch niemanden rauswirft.
- Gleichzeitige Erneuerungen teilen sich ein Promise, es gibt nie zwei parallele Refresh-Aufrufe.
- **Auf allen Geräten abmelden** (Einstellungen → Konto und Anmeldung): ruft Cognito `GlobalSignOut` mit einem frischen Access-Token auf. Danach sind alle Refresh-Tokens des Nutzers ungültig, andere Geräte fliegen spätestens nach einer Stunde raus, wenn ihr Token abläuft. Der Siri-Schlüssel ist davon unabhängig und wird bei Bedarf über „Schlüssel erzeugen“ ersetzt.


**Refresh-Token im Cookie:** Nach jeder Anmeldung gibt die App den Refresh-Token einmal an `POST /api/auth/session` ab (Lambda `web-infra/auth/session.py` hinter CloudFront). Er liegt danach in einem HttpOnly-, Secure-, SameSite=Strict-Cookie für `/api/auth`, das kein Script lesen kann, und verschwindet aus dem localStorage. Erneuert wird über `POST /api/auth/refresh`, Abmelden widerruft den Token über `POST /api/auth/logout`. Alle drei verlangen den Header `X-Quarto-Auth: 1`. Alte Anmeldungen ziehen beim nächsten Erneuern um. Ist `/api/auth` nicht erreichbar, bleibt der Token wie bisher im localStorage.
### Prüfung im Backend

- Der JWT-Authorizer im API Gateway prüft Signatur, Aussteller und Audience (Client-ID).
- `api.py` liest `cognito:username` aus den Claims und sucht das Profil mit diesem Namen (Groß- und Kleinschreibung egal). Die Zuordnung wird pro Lambda-Instanz gecacht.
- Steht in der URL eine andere `userId` als die des Tokens, gibt es 403. Im Body wird `user_id` immer mit der ID aus dem Token überschrieben. So kann niemand fremde Daten lesen oder schreiben, selbst mit gültigem Token.

### Konten und Rollen

Selbstregistrierung ist aus. Es gibt zwei Arten von Konten:

- **Hauptkonto ohne Rolle** (David): darf alles, Finanzen zusätzlich nur mit Eintrag in `FINANZEN_USERS`. Braucht einen Cognito-User (Konsole oder `aws cognito-idp admin-create-user` und `admin-set-user-password --permanent`) und ein Profil in DynamoDB mit `PK = USER#<id>`, `SK = PROFILE` und `name` gleich dem Cognito-Benutzernamen.
- **Konto mit Rolle**: Die Rolle ist eine Cognito-Gruppe, ihre Bereiche stehen in [`rollen.json`](rollen.json) im Repo-Root. Bereiche sind `todo` (Heute, Alle, Benachrichtigungen, Siri, Planta), `aufbruch`, `kino`, `geschenke`, `dates` (Date Nights), `retro` (Retro Romantico), `fitness` (Fitness), `kinder` (Kinder), `einkauf` (Einkaufsliste), `dinner` (Family Dinner, Rezepte, Kochansicht), `vorrat` (Haushalt, Lebensmittel) und `finanzen`. Bisher gibt es die Rolle `familie` mit Date Nights, Retro Romantico, Kino & TV, Geschenke, Fitness, Kinder, Einkaufsliste, Family Dinner sowie Haushalt und Lebensmittel.

**Konto mit Rolle anlegen:** Im Repo unter Settings → Secrets and variables → Actions das Secret `QUARTO_KONTEN` anlegen bzw. ergänzen, Format `name:rolle:mail`, mehrere mit Komma (etwa `judith:familie:judith@example.org`). Dann die Pipeline von Hand starten (Actions → Pipeline → Run workflow). Der To-Do-Stack legt den Cognito-User mit Gruppe an, Cognito schickt die Einladung mit vorläufigem Passwort an die Mail (7 Tage gültig). Beim ersten Login vergibt die Person ein eigenes Passwort (`NEW_PASSWORD_REQUIRED`), danach richtet sie die Authenticator-App ein. Das Profil in DynamoDB legt die To-Do-API beim ersten Aufruf selbst an (`name` mit großem Anfangsbuchstaben, `rolle`). Die Mail steht nur im Secret, nicht im öffentlichen Repo. Ist das vorläufige Passwort abgelaufen: `EINLADUNG` in `todo/backend/lib/eleven-minutes-stack.ts` hochzählen und deployen, dann bekommen alle noch nicht angemeldeten Konten eine neue Einladung.

- Angelegt wird über die Cognito-API (`AwsCustomResource`: `AdminCreateUser`, `AdminAddUserToGroup`). Gibt es das Konto schon, ist das kein Fehler, die Gruppe setzt jeder Deploy erneut. Gelöscht wird nie etwas: Fehlt das Secret bei einem Deploy, bleibt alles, wie es ist. Ein Konto löschen oder die Mail ändern geht nur in der Cognito-Konsole.
- Ändert sich `rollen.json`, deployen To-Do, Einkauf und Web neu. Neue Gruppen legt der Stack automatisch an.

**Wie gesperrt wird:** Die Gruppen stehen im Token (`cognito:groups`, im HTTP-API als Text `[familie]`). Beide APIs lesen `rollen.json` beim Deploy als Umgebungsvariable `ROLLEN` (`rechte.py` in To-Do und Einkauf). Ein Konto ohne Gruppe darf alles, eine Gruppe, die es in `rollen.json` nicht gibt, darf nichts.

- To-Do-API: Jede Route gehört zu einem Bereich (`route_area` in `api.py`). Was nicht ausdrücklich `kino`, `aufbruch`, `geschenke`, `dates`, `retro`, `fitness` oder `kinder` ist, zählt als `todo`, neue Routen sind für Rollen also erst einmal gesperrt. Nur `GET /user` ist für jedes Konto offen. Bei Geschenken sehen Konten mit Rolle keine `mitglieder` und keine `hiddenFrom`-Listen und können die Sichtbarkeit nicht ändern (`person_body`), vor ihnen verborgene Personen fehlen wie bei allen. „Privat“ (`privat`) an einer Person: Nur `owner` (wer sie angelegt hat) sieht sie, das gilt für jedes Konto. Alte Personen ohne `owner` darf nur ein Konto ohne Rolle privat schalten. Kino & TV: Jedes Konto hat seine eigene Liste, dazu gibt es die gemeinsame Liste (`PK = KINO`).
- Einkauf-API: Jede Route nennt ihren Bereich in `@route`. `GET /state` und alle Antworten mit dem Stand leeren Felder ohne Recht (`staples` ohne `vorrat`, `recipes` und `meals` ohne `dinner`, `list` ohne `einkauf`).
- Finanzen: wie bisher nur `FINANZEN_USERS`.
- App (`web/src/rechte.ts`): Navigation nach denselben Regeln. Ohne `todo` fehlt der To-Do-Bereich, die App startet in der Einkaufsliste, und die Einstellungen zeigen in Einkauf und Freizeit nur Mitteilungen und Anmeldung. Gesperrt wird trotzdem auf dem Server.

### Zwei-Faktor

Nach Name und Passwort fragt die App nach dem 6-stelligen Code aus einer Authenticator-App (`SOFTWARE_TOKEN_MFA`, `web/src/Login.tsx`). Wer noch keine App eingerichtet hat, bekommt von Cognito `MFA_SETUP`: Die App zeigt einen QR-Code, einen Link `otpauth://…` (auf dem iPhone übernimmt die Passwörter-App den Code direkt) und das Geheimnis zum Abtippen, danach bestätigt man den ersten Code (`AssociateSoftwareToken`, `VerifySoftwareToken`, `RespondToAuthChallenge`).

In den Einstellungen unter „Konto und Anmeldung“ steht, ob Zwei-Faktor eingerichtet ist. Dort lässt sich die App auch im angemeldeten Zustand einrichten oder auf ein neues Handy umziehen (`SetUserMFAPreference`). Der alte Code gilt dann nicht mehr.

Bestehende Anmeldungen bleiben gültig, der Code kommt erst bei der nächsten Anmeldung mit Passwort. Der Siri-Kurzbefehl läuft mit eigenem Schlüssel und braucht keinen Code.

**Handy mit der Authenticator-App verloren:** Eine Wiederherstellung per Mail gibt es nicht. Mit Zugang zum AWS-Konto die App für den Nutzer zurücksetzen, danach richtet er sie beim nächsten Login neu ein:

```sh
aws cognito-idp admin-set-user-mfa-preference --region eu-central-1 \
  --user-pool-id "$(aws ssm get-parameter --name /quarto/cognito/user-pool-id --query Parameter.Value --output text --region eu-central-1)" \
  --username david --software-token-mfa-settings Enabled=false,PreferredMfa=false
```

Wer eine Authenticator-App mit Cloud-Backup nutzt (Passwörter-App von iOS, 1Password, Google Authenticator mit Konto), braucht das nie.


### Passkeys

Statt Passwort und Code geht die Anmeldung auch mit einem Passkey (Face ID, Touch ID). Angelegt wird er in jedem Bereich unter Einstellungen → Konto und Anmeldung, er liegt danach im iCloud-Schlüsselbund und gilt damit auch auf dem Mac. Beim Login füllt die App den zuletzt benutzten Namen vor, „Mit Face ID anmelden“ braucht dann nur einen Tipp. Passwort und Code bleiben als Rückfallweg.

- Pool: Feature-Plan Essentials, `AllowedFirstAuthFactors` PASSWORD und WEB_AUTHN, Relying Party `quarto.daviddimitrov.de`, User Verification `required`, `WebAuthnFactorConfiguration` `MULTI_FACTOR_WITH_USER_VERIFICATION`. Ein Passkey mit Face ID erfüllt damit die Zwei-Faktor-Pflicht.
- Client: zusätzlich `ALLOW_USER_AUTH`.
- Login: `InitiateAuth` mit `USER_AUTH` und `PREFERRED_CHALLENGE=WEB_AUTHN`, der Browser unterschreibt `CREDENTIAL_REQUEST_OPTIONS`, `RespondToAuthChallenge` schickt `CREDENTIAL`. Anlegen über `StartWebAuthnRegistration` und `CompleteWebAuthnRegistration` mit dem Access-Token (`web/src/auth.ts`, Umrechnung in `web/src/webauthn.ts`).

## Datenbank

Single-Table-Design: Alle Daten eines Nutzers liegen unter einem Partition Key, eine Query holt alles. Bei einer Handvoll bis wenigen hundert Aufgaben ist das schneller und billiger als jeder Index.

### Profil

`PK = USER#<id>`, `SK = PROFILE`

| Attribut | Typ | Bedeutung |
|---|---|---|
| `name` | String | Login-Name, muss zum Cognito-User passen |
| `default_duration` | Zahl | tägliches Zeitlimit in Minuten (Einstellungen: „Zeit pro Tag“) |
| `max_duration` | Zahl | Obergrenze inklusive Übertrag (Einstellungen: „Höchstens“) |
| `budget` | Zahl | heutiges Budget, vom Collector jede Nacht berechnet |
| `done_minutes` | Zahl | heute erledigte private Minuten |
| `done_date` | String | Datum, zu dem `done_minutes` gehört, ISO `YYYY-MM-DD` |
| `vacation_from`, `vacation_to` | String | Urlaub (Arbeit pausiert), beide Tage inklusive |
| `travel_from`, `travel_to` | String | Reise („nur zu Hause“ pausiert), beide Tage inklusive |
| `morgens_um` | Text | Uhrzeit der Morgenmitteilung, siehe [Benachrichtigungen](#benachrichtigungen). Fehlt sie, gilt die aus der alten Liste `notifications` (`kind = morgen`), sonst 7:30 |
| `push_todo`, `push_freizeit`, `partner_push` | Bool | Mitteilungen von To-Do, Freizeit und Einkauf (`partner_push`), fehlt = an |
| `quick_key_hash` | String | SHA-256 des Schlüssels für den Siri-Kurzbefehl |

### Aufgabe

`PK = USER#<id>`, `SK = TASK#<uuid>`

| Attribut | Typ | Bedeutung |
|---|---|---|
| `id` | String | UUID ohne Bindestriche, identisch mit dem Teil hinter `TASK#` |
| `name` | String | Titel |
| `kontext` | String | `privat` (Standard) oder `arbeit` |
| `duration` | Zahl | Dauer in Minuten, nur privat |
| `priority` | Zahl | 1 ASAP, 2 Hoch, 3 Mittel, 4 Niedrig, nur privat |
| `due_date` | String | nächste Fälligkeit, ISO |
| `rhythm` | Zahl | Intervall in Tagen, wenn der Rhythmus eine Zahl ist |
| `regel` | String | Kalenderregel statt Intervall, siehe unten |
| `today` | Zahl | 1 = steht auf der Heute-Liste |
| `ordnung` | Zahl | Sortierschlüssel für Drag & Drop |
| `spontan` | Bool | Kopie eines Evergreens auf heute, bleibt bis erledigt |
| `long_term` | Bool | einmalige Aufgabe (in der Oberfläche „Einmalig“, technisch weiter `long_term`) |
| `deadline` | String | Deadline einmaliger Aufgaben, ISO |
| `notiz` | String | Freitext, Links werden im Frontend klickbar |
| `subtasks` | Liste | `[{id, name, done}]` |
| `zuletzt` | String | Tag des letzten Abhakens einer Serie, ISO; fehlt bis zum ersten Mal (gespeichert seit 29.12.2026) |
| `inaktiv` | Bool | Serie ruht, kommt nicht auf Heute |
| `zuhause` | Bool | geht nur zu Hause, ruht auf Reisen; fehlt = kommt überall |
| `evergreen` | Bool | Vorlage für immer wieder anfallende Kleinigkeiten |

### Kino & TV

`PK = USER#<id>` (eigene Liste) oder `PK = KINO` (gemeinsame Liste aller Konten mit Kino-Recht), `SK = MEDIA#<movie|tv>-<tmdb-id>[-s<staffel>]`

| Attribut | Typ | Bedeutung |
|---|---|---|
| `tmdb_id`, `kind` | Zahl, String | Titel bei TMDB, `movie` oder `tv` |
| `title`, `poster`, `genres` | | Anzeige, Poster-URL von TMDB, Genres für spätere Vorschläge |
| `season`, `season_name` | | bei Serien die gewählte Staffel |
| `release_date` | String | Kino- oder Streamingstart in Deutschland, bei Staffeln das Startdatum |
| `where` | String | `kino` oder `stream` |
| `providers` | Liste | Streamingdienste in Deutschland (Abo, kostenlos, mit Werbung), bei Serien ohne Daten der Sender |
| `estimated` | Bool | Datum unsicher, etwa weltweiter Start statt deutscher |
| `watched` | Bool | geschaut |
| `ratings` | Map | je Nutzer-ID `{rating, year}`: 1 bis 3 Herzen, 0 = abgebrochen, ohne `rating` noch nicht bewertet; `year` = Schaujahr |
| `added`, `checked` | String | hinzugefügt am, zuletzt bei TMDB abgefragt |

`SK = KINO_MIG#v1` unter dem Hauptkonto markiert die einmalige Übernahme (Dezember 2026: bisher Geschautes bekam das Jahr 2026). Alte `MEDIA_NO#…`- und `MEDIA_SUGGEST#…`-Einträge der früheren Vorschläge werden nicht mehr gelesen.

### Push-Abo

`PK = USER#<id>`, `SK = PUSH#<erste 32 Zeichen des SHA-256 vom Endpoint>`

| Attribut | Typ | Bedeutung |
|---|---|---|
| `endpoint` | String | URL beim Push-Dienst des Geräts (Apple, Google, Mozilla) |
| `keys` | Map | `p256dh` und `auth` des Browsers für die Verschlüsselung |
| `created` | String | Zeitpunkt des Abos |

Ein Eintrag pro Gerät. Antwortet der Push-Dienst mit 404 oder 410, ist das Abo abgelaufen und wird gelöscht.

### Geschenke

Haushaltsweit unter `PK = GESCHENKE`, alle Konten sehen dieselbe Liste.

- `SK = PERSON#<id>`: `id`, `name`, `created`, `hidden_from` (Nutzer-IDs, die diese Person samt Ideen nicht sehen und nicht ändern können, die API antwortet dann mit 404).
- `SK = IDEE#<personId>#<id>`: `id`, `person`, `name`, `link` (nur http/https, ohne Schema wird `https://` ergänzt), `notiz`, `created`, `by`, `besorgt` und nach dem Verschenken `verschenkt` mit `anlass`, `datum` (Jahr) und `gut` (true/false, fehlt ohne Bewertung).
- `SK = TERMIN#<id>`: wiederkehrender Anlass mit `name`, `regel` (`MM-TT`, `ostern`, `muttertag`) und `personen`. Der Geburtstag einer Person ist auch ein TERMIN, mit `geburtstag` = Personen-ID. Früher von Hand angelegte Geburtstage („Otto“, „Geburtstag Otto“, nur mit dieser Person) erkennt `geburtstag_von` am Namen.

### Date Nights

`PK = DATES`, für den ganzen Haushalt (`dates.py`). `SK = MONAT#YYYY-MM`: je Punkt (`paar`, `david_1`, `david_2`, `judith_1`, `judith_2`) true, wenn das Date geplant ist. `SK = EVENT#<id>`: `art` (`event` oder `gutschein`), `name`, `datum` (Tag des Events oder Ablauf, leer nur bei Gutscheinen), `notiz`, `eingeloest`. Wer mit der Idee fürs Paar-Date dran ist, wechselt jeden Monat und wird aus dem Monat gerechnet (gerade Monate Judith). Mitteilungen um 18 Uhr deutscher Zeit an alle mit dem Bereich `dates`: am 1., 7., 14., 17., 20. und ab dem 23. täglich, solange etwas offen ist, dazu 30, 7 und 1 Tag vor Ablauf eines Gutscheins sowie 7 und 1 Tag vor einem Event.

Bei den Events stehen auch alle ungeschauten Kinofilme aus Kino & TV mit bekanntem Termin (`filme` in der Antwort, `media.offene_filme`), keine Serien und nichts, was schon im Streaming läuft (`where` = `kino`). Sie kommen aus der gemeinsamen Liste und aus den eigenen Listen aller Konten, jede Zeile nennt, wer den Film vorgemerkt hat. Gespeichert wird dafür nichts, gepflegt werden die Filme nur in Kino & TV.

### Fitness

`PK = FITNESS#<Nutzer-ID>`, jedes Konto hat seinen eigenen Stand (`fitness.py`). `SK = PLAN`: `uebungen` in der Reihenfolge des Plans, je Übung `id`, `name`, `einstellung` (am Gerät), `saetze`, `wdh` und `kg` (Gewicht fürs nächste Training), dazu `todo`, sobald das Wochen-To-do angelegt ist. `SK = TRAINING#YYYY-MM-DDTHHMM` (Beginn): `uebungen` mit `id`, `name` und `saetze` (`kg`, `wdh`).

Das laufende Training liegt bis zum Speichern nur auf dem Gerät (`web/src/todo/fitness.ts`), im Studio fehlt oft der Empfang. Dasselbe Training noch einmal zu schicken ändert nichts. Nach dem Speichern rechnet der Server das nächste Gewicht aus: alle geplanten Sätze mit allen Wiederholungen geschafft heißt 2,5 kg mehr, sonst bleibt das Gewicht des letzten Satzes. Mit dem ersten Plan entsteht für Konten ohne Rolle einmal die Serie „Training“ (`TASK#fitness`, alle 7 Tage). Ein Tipp darauf in Heute öffnet Fitness, ein gespeichertes Training hakt sie ab, ändern und löschen geht in Alle.

### Retro Romantico

`PK = RETRO`, für den ganzen Haushalt (`retro.py`). `SK = RUNDE#0001`: `start` (Tag, an dem sie aufging), `todo` (Schritt, dessen To-do angelegt ist), je Person `antworten#<Nutzer-ID>`, `fertig#<Nutzer-ID>` und `gemeldet#<Nutzer-ID>` (Mitteilung an den anderen ist raus), `gespraech` (Stand des gemeinsamen Teils: `seite`, `pause`, `schritte`, `wuensche`, `verschoben`, Listen in der Reihenfolge der Namen) und nach dem Abschluss `datum`. `SK = EINSTELLUNG`: `wochen` (Abstand, Standard 4).

Dabei sind alle Konten mit dem Bereich `retro`. Jeder füllt still aus; die Antworten des anderen liefert die API erst, wenn beide fertig sind, und ab dann lassen sie sich nicht mehr ändern. Danach führt die App beide an einem Handy Seite für Seite durch (`seiten` in `web/src/todo/retro.ts`): vor jeder Kategorie ein Titel, dann erst Judith, dann David, auf jeder Seite nur eine Sache. Der Stand bleibt beim Schließen und in der 20-Minuten-Pause erhalten. Ein verschobenes Thema ist beim nächsten Ausfüllen schon eingetragen. Die nächste Runde öffnet `wochen` nach `datum`, angelegt wird sie beim ersten Laden oder um 18 Uhr. Alle mit dem Bereich `todo` bekommen dabei das einmalige To-do „Retro ausfüllen“ (`TASK#retro-ausfuellen-<nr>`), es hakt sich mit den eigenen fertigen Antworten ab. Sind beide fertig, kommt „Retro machen“ (`TASK#retro-machen-<nr>`), es hakt sich mit dem Abschluss des Gesprächs ab. Beide stehen sofort auf Heute und sind an dem Tag fällig, an dem sie entstehen. Frühere Runden bleiben vollständig nachlesbar. Echte Antworten stehen nur in der Datenbank, nie in diesem öffentlichen Repo.

### Kinder

`PK = KINDER`, für den ganzen Haushalt (`kinder.py`). `SK = KIND#<id>`: `name`, `geburtstag`, `erwartet` (noch nicht geboren, `geburtstag` ist dann der errechnete Termin), `werte` (`{feld: {wert, stand}}`, erlaubte Felder in `WERTE`) und `felder` (selbst benannt, `{id: {titel, text}}`). `stand` ist der Tag, an dem ein Wert zuletzt eingetragen oder mit „Stimmt noch“ bestätigt wurde; Größen ab 4 Monaten zeigen „noch richtig?“. `PUT` ändert nur, was mitgeschickt wird, damit sich zwei Geräte nicht überschreiben. `SK = KONTAKT#<id>`: `rolle`, `name`, `adresse`, `telefon`, `website`, `kinder` (IDs). Echte Angaben stehen nur in der Datenbank, nie in diesem öffentlichen Repo.

### Glücksmomente

`PK = USER#<id>`, `SK = GLUECK#YYYY-MM-DD`: ein Eintrag pro Tag mit `text` (leer = „Heute nicht“) und `stufe` (0 Tag, 1 Woche, 2 Monat, 3 Jahr, steigt mit jeder Wahl). Eintragen geht für die laufende Woche. Die Woche (Mo bis So) zählt zu dem Monat und Jahr, in dem ihr Sonntag liegt. Was gerade offen ist, rechnet `gluecksmomente.py`; die beiden To-dos in Heute (Eintrag, Wahl) sind nicht als Aufgabe gespeichert, zählen aber am App-Icon und in Mitteilungen mit.

Jede Woche ist ein Sternbild, jeder Tag mit Text ein Stern. Die Form hängt nur am Sonntag der Woche, die Farbe am Text; gespeichert wird davon nichts (`web/src/todo/sternbild.ts`, Canvas). Gewählte Momente leuchten golden. Die Sammlung zeigt eine Woche, einen Monat oder das Jahr als Flug von Woche zu Woche.

### Tagebuch

`PK = USER#<id>`, `SK = TAGEBUCH#YYYY-MM-DD`: ein Eintrag pro Tag, nur Auswahlfelder (`FELDER` in `tagebuch.py` und `web/src/todo/tagebuch.ts`, Optionen von schlecht nach gut). Alle sichtbaren Felder sind Pflicht, bei 0 mg entfallen `einnahme` und `wirkung_endet`, bei vergessener Einnahme `wirkung_endet`. Jeder Tag ab `START` lässt sich nachtragen und ändern. `tagebuch_aus` im Profil (Einstellungen > Tagebücher) blendet To-do und Menüpunkt aus, Einträge bleiben. Echte Einträge stehen nur in der Datenbank, nie in diesem öffentlichen Repo.

### Bauchtagebuch

`PK = USER#<id>`, `SK = BAUCH#YYYY-MM-DD`: ein Eintrag pro Tag, nur Auswahlfelder (`FELDER` in `bauchtagebuch.py` und `web/src/todo/bauchtagebuch.ts`). `gegessen` ist eine Mehrfachauswahl als Text („Kaffee, Gluten“, ohne Auswahl „nichts“). Ohne Stuhlgang entfallen `form` und `drang`, `diaet` gibt es nur in den Phasen „ohne“ und „gegenprobe“.

`SK = BAUCHPLAN`: `text` ist der Plan, eine Zeile pro Phase, `erledigt` die ersten Tage der Phasen, deren To-do abgehakt ist. Aufbau einer Zeile:

```
von | bis | art | lebensmittel | hinweis
01.03.2027 | 07.03.2027 | ohne | Nüsse | Müsli ohne Nüsse kaufen
```

`art` ist `normal`, `ohne`, `gegenprobe` oder `info`, `lebensmittel` ist nur bei `ohne` und `gegenprobe` Pflicht. Beim Speichern prüft die API Datum, Art und Überschneidungen und nennt die Zeile. Einträge hängen nur am Datum, der Plan lässt sich also jederzeit ändern. `bauch_aus` im Profil (Einstellungen > Tagebücher) blendet To-do, Wechsel-To-dos und Menüpunkt aus, Einträge und Plan bleiben. Echte Einträge und Pläne stehen nur in der Datenbank, nie in diesem öffentlichen Repo.

### Plan für morgen

`PK = USER#<id>`, `SK = PLAN#YYYY-MM-DD` (Zieltag): `drin` sind die IDs der gewählten Aufgaben, `stand` der Termin jeder angebotenen Aufgabe beim Planen. Passt der Termin nicht mehr, gilt der Plan für sie nicht. Gewählte Evergreens liegen sofort als spontane Kopie `TASK#ev-<Evergreen>-<Zieltag>` mit Fälligkeit am Zieltag bereit. Der Nachtlauf löscht Pläne vergangener Tage. Logik in `morgen.py` und `collect_today.auswahl`.

### Aufbruch

`PK = USER#<id>`, `SK = AUFBRUCH#PLAN`: der aktuelle Plan mit `date`, `arrival` (HH:MM) und `steps` in zeitlicher Reihenfolge. Jeder Schritt hat `name`, `start` (HH:MM), `fixed` (feste Startzeit wie die Bahn) und optional `minutes`. Ist der Tag vorbei, liefert die API keinen Plan mehr.

`SK = AUFBRUCH#VORLAGE`: die Schrittnamen (`steps` mit Standarddauer und `fixed`) und `history`, die letzten 10 Pläne, einer pro Datum. Daraus berechnet `aufbruch.suggestions` die zuletzt benutzte Dauer je Schritt und je Schritt die üblichen Vorgänger.

Leere Werte werden nicht gespeichert, das Attribut fehlt dann einfach.

### Rhythmus und Regeln

Der Rhythmus wird als Text eingegeben und in `rhythm` oder `regel` übersetzt (`parse_rhythm`). In der API kommt er als Text zurück (`rhythm_label`).

| Eingabe | gespeichert | nächste Fälligkeit nach Erledigung |
|---|---|---|
| `7` | `rhythm = 7` | heute + 7 Tage |
| `do` (mo, di, mi, do, fr, sa, so) | `regel = woche:3` | nächster Donnerstag |
| `15.` | `regel = monatstag:15` | nächster 15., in kurzen Monaten der letzte Tag |
| `eom` (auch `monatsende`, `ende`, `letzter`) | `regel = monat:letzter` | nächster Monatsletzter |
| `0` oder leer | nichts | einmalig, wird beim Erledigen gelöscht |

Bei Zahlen zählt das Intervall ab dem Tag des Erledigens, eine verspätet erledigte Aufgabe verschiebt also den Takt. Bei Regeln zählt der Kalender: Ausgangspunkt ist der spätere von heute und dem bisherigen Fälligkeitstag.

### Ordnung

`ordnung` ist ein Gleitkommaschlüssel (Fractional Indexing). Wird eine Aufgabe zwischen zwei andere gezogen, bekommt sie den Mittelwert der Nachbarn, am Rand Nachbar ± 1000. Es muss also immer nur die verschobene Aufgabe gespeichert werden. Neue Aufgaben außerhalb von Heute landen mit höchster Ordnung + 1000 am Ende.

Auf Heute gibt es eine Standardreihenfolge in drei Gruppen (`ordering.py`, im Frontend `orderGroup`/`slotOrdnung`): Evergreens und Spontanes oben, Serien (inklusive Pflanzen) in der Mitte, Einmaliges unten. Der Nachtlauf nummeriert Heute danach neu (1000, 2000, …), innerhalb einer Gruppe bleibt die Handreihenfolge vom Vortag erhalten. Kommt tagsüber etwas dazu (Evergreen-Chip, Siri, Planta, Einmalig per Menü oder Wischen), landet es am Ende seiner Gruppe. Per Hand umsortieren geht jederzeit und hält bis zum nächsten Morgen. Wer eine Einmalig-Aufgabe gezielt zwischen andere zieht, behält diese Stelle.

## API

Basis-URL: `https://vs7ubni3p3.execute-api.eu-central-1.amazonaws.com/`. Alle Routen brauchen das ID-Token, Antworten sind JSON.

| Methode und Pfad | Funktion | Beschreibung |
|---|---|---|
| `GET /user?user_name=` | `list_users` | Profil zum Namen, liefert die Nutzer-ID |
| `GET /user/{userId}/profile` | `get_profile_route` | Limits, heutiges Budget, heute erledigte Minuten |
| `PUT /user/{userId}/profile` | `put_profile_route` | Limits, Abend-Uhrzeit und Ort setzen |
| `PUT /user/{userId}/auszeit` | `auszeit_put` | Urlaub und Reise setzen oder beenden, `zuhause` je Aufgabe |
| `POST /user/{userId}/quick-key` | `create_quick_key` | neuen Schlüssel für den Siri-Kurzbefehl erzeugen |
| `POST /quick` | `quick_add` | Siri-Kurzbefehl, ohne Cognito, siehe unten |
| `POST /bestellmail` | `bestellmail` | Bestellmail vom Apps Script, ohne Cognito, Schlüssel im Header `X-Quarto-Key` |
| `GET /user/{userId}/bestellungen` | `bestellungen_get` | offene Fragen „Behalten oder zurück?“ |
| `PUT /user/{userId}/bestellungen/{bestellId}` | `bestellungen_put` | `{"antwort": "behalten" \| "zurueck"}` |
| `GET /media/search?q=` | `media_search` | Filme und Serien bei TMDB suchen |
| `GET /media/tv/{tmdbId}/seasons` | `media_seasons` | Staffeln einer Serie mit Startdatum |
| `GET /user/{userId}/media` | `media_list` | eigene und gemeinsame Liste Kino & TV (`shared`, eigene `rating`/`year`, `others` = Herzen der anderen) |
| `POST /user/{userId}/media` | `media_add` | hinzufügen, Body `{type, tmdbId, season?, shared?}`, 409 wenn schon auf einer Liste |
| `PUT /user/{userId}/media/{mediaId}` | `media_update` | eigene Bewertung `{rating, year}` (setzt geschaut) oder verschieben `{shared}` |
| `PATCH /user/{userId}/media/{mediaId}/watched` | `media_watched` | geschaut umschalten (Schaujahr = dieses Jahr, zurück löscht alle Bewertungen) |
| `DELETE /user/{userId}/media/{mediaId}` | `media_delete` | entfernen |
| `GET /push/key` | `push_key` | öffentlicher VAPID-Schlüssel für das Abo im Browser |
| `POST /user/{userId}/push` | `push_subscribe` | Push-Abo speichern, Body `{"subscription": …}` |
| `DELETE /user/{userId}/push` | `push_unsubscribe` | Push-Abo löschen, Body `{"endpoint": …}` |
| `POST /user/{userId}/push/test` | `push_test` | sofort an alle Geräte senden: Morgennachricht oder ein Testtext |
| `POST /user/{userId}/redistribute` | `redistribute` | überfällige private Aufgaben auf die kommenden Tage verteilen |
| `GET/PUT /user/{userId}/push/settings` | `push_settings_get/put` | Mitteilungen: `todo`, `einkauf`, `freizeit` (Bool), `morgens` (HH:MM, volle Viertelstunde). `PUT` ändert nur, was mitkommt |
| `GET /user/{userId}/tasks?kontext=` | `list_tasks` | alle nicht langfristigen Aufgaben, nach Fälligkeit |
| `GET /user/{userId}/tasks/today?kontext=` | `list_tasks` | Aufgaben mit `today = 1`, nach Ordnung |
| `GET /user/{userId}/tasks/long?kontext=` | `list_tasks` | langfristige ohne `today`, nach Ordnung |
| `PATCH /user/{userId}/tasks/today` | `collect` | Collector sofort laufen lassen (ohne Nachtmodus) |
| `POST /task` | `create_task` | Aufgabe anlegen |
| `GET /user/{userId}/task/{taskId}` | `get_task` | eine Aufgabe |
| `PUT /user/{userId}/task/{taskId}` | `update_task` | Felder ändern, nur die mitgeschickten |
| `DELETE /user/{userId}/task/{taskId}` | `delete_task` | löschen |
| `PATCH /user/{userId}/task/{taskId}/done` | `set_done` | erledigt, siehe Fachlogik |
| `PATCH /user/{userId}/task/{taskId}/today` | `toggle_today` | Heute-Markierung umschalten |
| `PATCH /user/{userId}/task/{taskId}/tomorrow` | `shift(1)` | fällig morgen, runter von heute |
| `PATCH /user/{userId}/task/{taskId}/next-week` | `shift(7)` | fällig in 7 Tagen, runter von heute |
| `GET /user/{userId}/dates` | `dates_get` | Date Nights: Punkte des laufenden Monats, wer mit der Idee dran ist, Events und Gutscheine |
| `PUT /user/{userId}/dates/punkte/{punkt}` | `dates_put` | Punkt abhaken oder zurücknehmen (`erledigt`, `monat`) |
| `GET /user/{userId}/fitness` | `fitness_get` | Fitness: Plan und alle Trainings |
| `PUT /user/{userId}/fitness/plan` | `fitness_plan` | ganzen Plan ersetzen (`uebungen`) |
| `PUT /user/{userId}/fitness/trainings/{start}` | `fitness_training` | Training speichern, steigert die Gewichte und hakt das Wochen-To-do ab |
| `DELETE /user/{userId}/fitness/trainings/{start}` | `fitness_delete` | Training löschen |
| `GET /user/{userId}/retro` | `retro_get` | Retro Romantico: laufende Runde, nächster Termin, frühere Runden |
| `PUT /user/{userId}/retro` | `retro_wochen` | Abstand in `wochen` (1 bis 12) |
| `PUT /user/{userId}/retro/antworten` | `retro_antworten` | eigene Antworten speichern (`nr`, `antworten`, `fertig`) |
| `PUT /user/{userId}/retro/gespraech` | `retro_gespraech` | Stand des gemeinsamen Teils (`nr`, `gespraech`), `fertig` schließt ab |
| `POST /user/{userId}/dates/events` | `event_save` | Event oder Gutschein anlegen (`art`, `name`, `datum`, `notiz`) |
| `PUT /user/{userId}/dates/events/{eventId}` | `event_save` | ändern, bei Gutscheinen auch `eingeloest` |
| `DELETE /user/{userId}/dates/events/{eventId}` | `event_delete` | löschen |
| `GET /user/{userId}/kinder` | `kinder_get` | Kinder mit allen Angaben und Kontakte |
| `POST /user/{userId}/kinder` | `kind_add` | Kind anlegen (`name`, `geburtstag`, `erwartet`) |
| `PUT /user/{userId}/kinder/{kindId}` | `kind_put` | einzelne Angaben ändern (`name`, `geburtstag`, `erwartet`, `werte`, `felder`), leer entfernt |
| `DELETE /user/{userId}/kinder/{kindId}` | `kind_delete` | Kind löschen |
| `POST /user/{userId}/kinder/kontakte` | `kontakt_save` | Kontakt anlegen |
| `PUT /user/{userId}/kinder/kontakte/{kontaktId}` | `kontakt_save` | Kontakt ändern |
| `DELETE /user/{userId}/kinder/kontakte/{kontaktId}` | `kontakt_delete` | Kontakt löschen |
| `GET /user/{userId}/geschenke` | `geschenke_get` | Personen mit Ideen (ohne die vor einem verborgenen), Anlässe (Standard plus bisher benutzte), Mitglieder für „Verbergen vor …“ |
| `POST /user/{userId}/geschenke/personen` | `person_add` | Person anlegen (`name`, `geburtstag` als `MM-TT` oder `null`, `post`, `privat`, `hiddenFrom`) |
| `PUT /user/{userId}/geschenke/personen/{personId}` | `person_put` | dieselben Felder ändern |
| `DELETE /user/{userId}/geschenke/personen/{personId}` | `person_delete` | Person mit allen Ideen löschen |
| `POST /user/{userId}/geschenke/personen/{personId}/ideen` | `idee_add` | Idee anlegen (`name`, `link`, `notiz`) |
| `PUT /user/{userId}/geschenke/personen/{personId}/ideen/{ideaId}` | `idee_put` | Idee ändern, `besorgt` setzen, `verschenkt` setzen (`{anlass, datum, gut}`) oder mit `null` zurücknehmen |
| `DELETE /user/{userId}/geschenke/personen/{personId}/ideen/{ideaId}` | `idee_delete` | Idee löschen |
| `GET /user/{userId}/gluecksmomente` | `gluecksmomente_get` | alle Momente, ob heute noch offen ist und die fällige Wahl |
| `PUT /user/{userId}/gluecksmomente/{datum}` | `gluecksmomente_put` | eintragen (`text`) oder wählen (`stufe`) |
| `GET /user/{userId}/tagebuch` | `tagebuch_get` | alle Einträge und ob heute noch offen ist |
| `PUT /user/{userId}/tagebuch` | `tagebuch_schalten` | Tagebuch aus- oder einschalten (`aus`) |
| `PUT /user/{userId}/tagebuch/{datum}` | `tagebuch_put` | Tag eintragen oder ersetzen |
| `GET /user/{userId}/bauchtagebuch` | `bauchtagebuch_get` | Einträge, Plan, Phasen und anstehende Wechsel |
| `PUT /user/{userId}/bauchtagebuch` | `bauchtagebuch_aendern` | Plan speichern (`plan`), Wechsel abhaken (`wechsel`) oder Bauchtagebuch schalten (`aus`) |
| `PUT /user/{userId}/bauchtagebuch/{datum}` | `bauchtagebuch_put` | Tag eintragen oder ersetzen |
| `GET /user/{userId}/morgen` | `morgen_get` | Vorschlag oder Plan für morgen, mit allem zum Dazuholen |
| `PUT /user/{userId}/morgen` | `morgen_put` | Plan speichern (`datum`, `drin`) |
| `GET /user/{userId}/morgen/termine` | `termine_get` | Google-Termine für morgen, mit `?tag=heute` für heute, `fehler` wenn ein Kalender nicht lesbar war |
| `GET /user/{userId}/aufbruch` | `aufbruch_get` | aktueller Plan, Schritte mit Dauervorschlag, übliche Vorgänger (`before`) |
| `PUT /user/{userId}/aufbruch` | `aufbruch_put` | Plan speichern, aktualisiert den Verlauf |
| `DELETE /user/{userId}/aufbruch` | `aufbruch_delete` | Plan verwerfen |
| `PUT /user/{userId}/aufbruch/steps` | `aufbruch_steps` | Schrittvorlage ersetzen |

`kontext` ist `privat` (Standard) oder `arbeit`.

### Format einer Aufgabe

```json
{
  "id": "3f2a…",
  "name": "Küche putzen",
  "priorityLevel": { "id": 4, "name": "LOW" },
  "duration": 15,
  "dueDate": "2026-11-27",
  "rhythm": "21",
  "today": 1,
  "ordnung": 3000,
  "spontan": false,
  "longTerm": false,
  "kontext": "privat",
  "deadline": null,
  "notiz": null,
  "subtasks": [{ "id": "a1b2c3d4", "name": "Herd", "done": false }],
  "userId": { "id": "…", "name": "david", "default_duration": 15 }
}
```

### Eingaben

`parse` nimmt camelCase und snake_case an (`dueDate` oder `due_date`, `longTerm` oder `long_term`, `priorityLevel.id` oder `priority_level_id`). Leere Strings werden zu „nicht gesetzt“, Zahlen als Text werden umgewandelt. Unteraufgaben dürfen als Liste von Strings oder als Objekte kommen. Fehlende IDs werden ergänzt, leere Namen fallen weg.

Ein PUT ändert nur die mitgeschickten Felder. Das Frontend schickt beim Abhaken einer Unteraufgabe also nur `{ "subtasks": [...] }`, beim Verschieben nur `{ "ordnung": …, "today": … }`.

### Profil

```json
{ "name": "david", "dailyLimit": 15, "maxLimit": 30, "budgetToday": 18, "doneToday": 4,
  "vacationFrom": "2026-12-20", "vacationTo": "2027-01-10",
  "travelFrom": "2026-12-20", "travelTo": "2027-01-03" }
```

`PUT` prüft: beide Limits zwischen 1 und 240, Maximum mindestens so groß wie das Tageslimit. Sonst gibt es 400 mit deutscher Fehlermeldung. Urlaub und Reise setzt `PUT /auszeit`:

```json
{ "vacation": { "von": "2026-12-20", "bis": "2027-01-10" }, "travel": null, "zuhause": { "<taskId>": true } }
```

`null` beendet, was fehlt, bleibt unverändert.

### Siri-Kurzbefehl

`POST /quick` läuft (wie `POST /bestellmail`) ohne JWT-Authorizer, weil ein Kurzbefehl kein Cognito-Token erneuern kann. Stattdessen prüft `api.py` den Header `X-Quarto-Key`:

- Auf der Konto-Seite erzeugt „Schlüssel erzeugen“ einen zufälligen Schlüssel (`secrets.token_urlsafe`). Gespeichert wird nur sein SHA-256-Hash im Profil, der Schlüssel selbst wird genau einmal angezeigt. Ein neuer Schlüssel macht den alten ungültig.
- Der Kurzbefehl schickt `{"text": "…"}`. `quick_add` erkennt an festen Wörtern, was gemeint ist, und prüft in dieser Reihenfolge:

| Gesagt | Erkannt an | Wirkung | Antwort |
|---|---|---|---|
| „Was steht heute an?“, „Was ist noch offen?“ | Fragewort am Anfang, „steht an“, „noch offen“, „noch zu tun“ | nichts | offene private Aufgaben von heute, ASAP zuerst |
| „Küche erledigt“, „Hake Flur saugen ab“, „Toilette fertig“ | „erledigt“, „fertig“, „gemacht“, „abhaken“, „hake … ab“ | hakt die passende Aufgabe ab | „Küche saugen ist erledigt. Noch 2: …“ |
| „Einkaufen“, „Wäsche heute“, „Müll auf heute“ | Name eines Evergreens, allein oder mit „heute“, „auf heute“, „dazu“, „hinzufügen“ | Evergreen kommt als spontanes To-do auf heute, mit Kontext und offenen Unteraufgaben | „Einkaufen steht jetzt auf heute.“ |
| alles andere, „Arbeit …“ oder „a: …“ für Arbeit | | einmalige Aufgabe, optional mit `bis …` | „Steuer steht unter Einmalig, bis 31.7.“ |

- **Abhaken:** Gesucht wird unter den offenen privaten Aufgaben von heute, danach unter den einmaligen. Verglichen wird ohne Groß- und Kleinschreibung, Umlaute und Füllwörter. Ein Teilwort reicht, „Küche“ findet „Küche saugen“. Passen zwei Aufgaben gleich gut („Saugen erledigt“), fragt Siri nach, statt zu raten. Abgehakt wird wie in der App, mit nächster Fälligkeit und gezählten Minuten, aber ohne Rückgängig.
- **Deadlines:** wie im Einmalig-Feld `bis …`, zusätzlich Diktatformen wie „bis zum 3. Dezember“ und „bis 15. März 2027“. Satzzeichen, die Siri anhängt, werden entfernt.
- **Antwort:** immer reiner Text mit Status 200, den der Kurzbefehl anzeigt bzw. Siri vorliest. So klappt die Bedienung auch nur mit Kopfhörern.

Einrichtung in der Kurzbefehle-App: Kurzbefehl „Quarto“ mit den Aktionen *Nach Eingabe fragen* (Text), *Inhalte von URL abrufen* (POST auf `<ApiUrl>/quick`, Header `X-Quarto-Key`, JSON-Feld `text` = *Bereitgestellte Eingabe*) und *Ergebnis anzeigen*. Die Konto-Seite zeigt die Schritte samt URL beim Erzeugen des Schlüssels.

### Web Push

`push.py` kommt ohne Push-Bibliothek aus, nur mit `cryptography`:

- **Verschlüsselung (RFC 8291, aes128gcm):** pro Nachricht ein neues P-256-Schlüsselpaar, ECDH mit dem Schlüssel des Browsers, HKDF mit dessen `auth`-Secret, AES-128-GCM. Der Body besteht aus Salt, Record-Größe, eigenem öffentlichem Schlüssel und Ciphertext.
- **Anmeldung (RFC 8292, VAPID):** ein mit ES256 signiertes JWT mit `aud` = Origin des Push-Dienstes, `exp` = 12 Stunden, `sub` = Kontakt-Mail. Dazu der öffentliche Schlüssel im Header `Authorization: vapid t=…, k=…`.
- **Versand** per `urllib` mit `TTL` 12 Stunden und `Urgency: high`, damit Apple sofort zustellt. Mit `normal` darf der Push-Dienst Nachrichten bündeln und um Minuten verzögern. Ein ausgeschaltetes Handy bekommt die Nachricht also noch bis zum Abend.

### Fehler

404 bei unbekannter Route, Aufgabe oder Profil, 403 bei fremder Nutzer-ID, 500 mit Fehlertext bei Ausnahmen. Die Ausnahme landet zusätzlich in CloudWatch Logs.

### Planta

Fällige Pflanzenaufgaben aus der Planta-App (`planta.py`, öffentliche API `public.planta-api.com/v1`, braucht Planta Premium).

- **Verbinden:** Im Konto einen Code von `getplanta.com/apps/manage` einfügen. `POST /user/{userId}/planta` tauscht ihn gegen Access- und Refresh-Token und gleicht sofort ab. Die Tokens liegen im Item `SK = PLANTA` (DynamoDB verschlüsselt im Ruhezustand), abgelaufene Access-Tokens werden automatisch erneuert. `DELETE` trennt, bestehende Pflanzenaufgaben bleiben.
- **Abgleich:** Nachts direkt nach dem Collector (CollectFn), dazu per „Jetzt abgleichen“ (`POST /user/{userId}/planta/sync`). Nur Gießen und Düngen mit Termin bis heute. Besprühen, Reinigen, Umtopfen und Rückschnitt werden ignoriert und bleiben in Planta unangetastet.
- **Aufgaben:** Eine pro Pflanze und Aktion, etwa „Monstera gießen · Wohnzimmer“, privat, ASAP, Dauer 0, immer auf heute. Erkannt über `planta_key = <pflanzen-id>:<aktion>`, dazu `planta_plant` und `planta_action`. Der Collector fasst sie nicht an. Verschobene stehen beim nächsten Abgleich wieder auf heute, was in Planta nicht mehr fällig ist (etwa direkt dort abgehakt), wird gelöscht.
- **Abhaken** in Quarto oder per Siri ruft `actions/complete` in Planta auf und löscht die Aufgabe. Schlägt Planta fehl, kommt sie beim nächsten Abgleich wieder.

## Fachlogik

### Vier Arten von Aufgaben

**Wiederkehrend:** der Normalfall im Haushalt. Hat Fälligkeit, Rhythmus, Dauer und Priorität. Der Collector holt sie auf die Heute-Liste, wenn sie fällig sind und ins Budget passen. Saisonales wie der Adventskalender lässt sich in Alle im Bearbeiten-Fenster (Knopf „Aktiv“ neben dem Titel) oder über ⋯ bzw. Wischen nach links inaktiv schalten (`inaktiv`): Dann fehlt es auf Heute, in „Morgen planen“, bei Ersatz-Vorschlägen, beim Neu-Verteilen und in Mitteilungen, bis man es im Abschnitt „Inaktiv“ wieder einschaltet. Ein abgelaufener Termin steht danach auf heute.

**Spontan:** Entsteht nur noch per Tipp auf einen Evergreen-Chip, ein eigenes Eingabefeld gibt es nicht mehr. Steht sofort auf heute (`today = 1`), hat keine Dauer und keinen Rhythmus und bleibt auf heute, bis es erledigt ist. Mit „Nicht heute“ fällt es weg, der Nachtlauf löscht die Kopie, der Evergreen bleibt. In Alle stehen diese Kopien nicht. Mit Morgen oder Nächste Woche lässt es sich verschieben: Es bekommt das Datum, verschwindet von Heute und steht bis dahin mit unter Einmalig, rechts der Tag der Rückkehr („in 1w“). Am Zieltag holt der Nachtlauf es zurück auf heute (Arbeit nur werktags), abgehakte Unteraufgaben bleiben abgehakt. Hakt man eine Aufgabe ab, bei der noch Unteraufgaben offen sind, fragt die App vorher nach („Noch 1 Schritt offen (Concur). Trotzdem erledigt?“).

**Einmalig:** Wird über das Einmalig-Feld angelegt, optional mit Deadline. Im Code und in der Datenbank heißt das weiterhin `long_term` bzw. „langfristig“. Steht in der eigenen Liste unter Heute und hat keine Fälligkeit. Per Drag & Drop wandert sie auf heute und zurück. Am Tag der Deadline holt der Collector sie automatisch auf heute, vorher bleibt sie unter Einmalig mit der Markierung „in 1d“ usw. Arbeit nur an Werktagen, freitags auch das, was am Wochenende fällig wäre.

**Evergreen:** Vorlage für Dinge ohne Termin, die immer wieder anfallen: Einkaufen, Wäsche, Gießen, Müll, Duschen. Evergreens gibt es für Privat und Arbeit. Sie werden in Alle in einer eigenen Sektion gepflegt, je nach Umschalter. Im Eingabefeld macht `a:` vorn eine Arbeitsvorlage daraus; steht der Umschalter auf Arbeit, ist Arbeit der Standard. Ein Tipp auf einen Evergreen öffnet den Bearbeiten-Dialog mit Name, Unteraufgaben und Notiz, ohne Termin, Rhythmus, Priorität und Dauer. Beispiel: ONSITE mit Hinzug buchen, Rückzug buchen, Hotel buchen, Concur. Auf der Heute-Seite stehen Evergreens als Chips ganz unten, Arbeitsvorlagen nur Montag bis Freitag. Ein Tipp legt eine spontane Kopie an: gleicher Name, gleicher Kontext, alle Unteraufgaben offen, ohne Dauer. Die Kopie bleibt, bis sie erledigt ist. Der Chip ist grau, solange ein To-do mit diesem Namen auf heute steht. Der Collector ignoriert Evergreens.

### Priorität

ASAP, Hoch, Mittel und Niedrig steuern die Reihenfolge im Collector. ASAP ist für Dinge wie „Kontaktlinsen wechseln“, die am Fälligkeitstag auf jeden Fall drankommen sollen: Sie stehen in der Sortierung vor allem anderen und bekommen ihre Minuten zuerst.

### Privat und Arbeit

Jede Aufgabe hat einen Kontext.

- **Privat:** mit Dauer, Priorität und Zeitbudget, an allen sieben Tagen.
- **Arbeit:** ohne Dauer, Priorität und Budget. An Werktagen (Mo–Fr) kommt alles Fällige auf die Arbeit-Liste, am Wochenende nichts. Beispiele: Outlook aufräumen alle 7 Tage, Snapshot alle 30 Tage, Staffit und Core Weekly.

Heute und Einmalig zeigen Privat und Arbeit gemeinsam, Arbeit nur Montag bis Freitag (`kontext=alle`, gefiltert im Backend über `visible_today`). Arbeitsaufgaben haben dort einen gedämpft blauen Text, Privates bleibt weiß. Alle hat weiter einen Umschalter Privat/Arbeit und zeigt Arbeit immer. Im Einmalig-Feld macht `a:` oder `Arbeit:` vorn eine Arbeitsaufgabe daraus, etwa `a: Folien bis fr`. Siri und die Zahl am App-Icon zählen ebenso: Privat immer, Arbeit werktags.

### Erledigen

`set_done`:

1. Ist die Aufgabe privat, nicht langfristig und hat eine Dauer, werden ihre Minuten auf `done_minutes` des Profils addiert. Ist `done_date` nicht heute, beginnt der Zähler bei null.
2. Spontane Aufgaben und solche ohne nächste Fälligkeit (einmalig, langfristig) werden gelöscht.
3. Wiederkehrende bekommen die nächste Fälligkeit, `today = 0` und alle Unteraufgaben wieder auf offen.

Unteraufgaben werden nie automatisch erledigt, auch wenn alle abgehakt sind. Die Hauptaufgabe hakt man selbst ab.

### Geschenke

Geschenke pro Person, für den ganzen Haushalt, mit zwei Reitern (Konten mit Rolle sehen nur Personen):

- **Anlässe**: der nächste groß mit Countdown, alle bis 30 Tage danach klein, der Rest eingeklappt. Ein Geburtstag öffnet die Person, jeder andere Anlass sein Formular.
- **Personen**: alphabetisch, mit Geburtstag und Ideenzahl. Das Formular fragt Name, Geburtstag (Tag und Monat oder „Weiß ich nicht“), „Per Post“ und „Nur ich sehe diese Liste“. Ein Geburtstag legt den Anlass automatisch an, auch nachgetragen; „Weiß ich nicht“ entfernt ihn.

Auf der Seite einer Person gibt es je Status einen Reiter (Ideen, Besorgt, Verschenkt) mit Kacheln. Die Tasche setzt eine Idee auf besorgt, das Paket auf verschenkt: Anlass, Jahr und ob es gut ankam (Smiley, freiwillig und unter „Verschenkt“ nachtragbar). Nach dem Bewerten springt das Paket auf. Antippen einer Kachel öffnet Name, Link, Notiz, Status und Löschen.

### Aufbruch

Für Tage, an denen man früh irgendwo sein muss. Man gibt Tag (Standard morgen) und Ankunft an und baut den Plan rückwärts: „Was kommt davor?“ zeigt die Schritte als Chips, die üblichen Vorgänger des frühesten Schritts zuerst. Jeder Schritt hat eine Dauer (startet dann so, dass er beim nächsten endet) oder eine feste Startzeit wie die Bahn, mit optionaler Dauer. Vorgeschlagen ist die zuletzt benutzte Dauer, ein Tipp auf eine andere ändert sie. Mit „Neu“ kommen eigene Schritte dazu und landen in der Vorlage. Ist Aufstehen gesetzt, steht die Uhrzeit groß oben. Zwischen Schritten zeigt der Plan „x min frei“ oder „x min zu knapp“. Antippen ändert oder löscht einen Schritt, Ändern einer Dauer verschiebt alles davor. Am Tag des Plans steht oben auf Heute eine Leiste mit dem nächsten Schritt. Mitteilungen gibt es bewusst keine.

### Nicht heute, morgen, nächste Woche

- **Nicht heute:** schaltet nur `today` um, die Fälligkeit bleibt. Die Aufgabe kann also morgen wieder auftauchen.
- **Morgen / Nächste Woche:** setzt die Fälligkeit auf heute + 1 bzw. + 7 und `today = 0`.

### Budget und Übertrag

- **Tägliches Zeitlimit** (`default_duration`): so viele private Minuten plant der Collector pro Tag ein.
- **Übertrag:** Bleiben abends geplante private Minuten offen, kommen sie auf das Budget des nächsten Tages: `budget = min(Maximum, Tageslimit + offene Minuten)`. So rutscht ein schlechter Tag nicht einfach weg, kann sich aber auch nicht endlos aufstauen.
- **Maximum** (`max_duration`): Deckel für das Budget mit Übertrag.

Spontane und langfristige Aufgaben zählen weder zum Budget noch zum Übertrag.

### Rückstand neu verteilen

Liegt mehr überfällig, als der Puffer zwischen Bedarf und Limit in absehbarer Zeit abbaut, zeigt die Konto-Seite unter dem Bedarf die Anzahl überfälliger Aufgaben und ihre Minuten, dazu den Knopf „Neu verteilen“. `redistribute`:

- nimmt alle überfälligen privaten wiederkehrenden Aufgaben, die nicht schon heute auf der Liste stehen
- sortiert sie nach relativem Rückstand, also überfälligen Tagen geteilt durch Rhythmus
- verteilt sie ab morgen auf die folgenden Tage: Pro Tag kommt höchstens so viel dazu, wie das Tageslimit über dem Bedarf frei lässt, mindestens 5 Minuten. Eine größere Aufgabe bekommt einen Tag für sich.
- setzt dafür nur `due_date`. Ab dem neuen Tag ist die Aufgabe normal fällig und läuft durch den Collector.

Nichts gilt als erledigt, nur die Fälligkeiten rücken. Bei Wochentags- und Monatsregeln stimmt der Tag dadurch einmal nicht, nach dem nächsten Erledigen wieder. Der Knopf lässt sich jederzeit erneut drücken, zum Beispiel nach Krankheit.

### Urlaub und Reisen

In den Einstellungen führt „Urlaub oder Reise planen“ Seite für Seite durch (`Auszeit.tsx`): Urlaub, Reise oder beides, je ein eigener Zeitraum im Kalender, bei Reisen je To-do die Frage „Geht das nur zu Hause?“, dann speichern. Gefragt wird nur nach privaten Serien und Deadlines, die bis zum Reiseende anstehen; die Antwort bleibt an der Aufgabe (auch im Bearbeiten-Fenster als „Nur zu Hause“). Der Start darf in der Vergangenheit liegen.

- **Urlaub** (`vacation`) pausiert die Arbeit, **Reise** (`travel`) pausiert Privates mit `zuhause` und die Pflanzen aus Planta. Alles andere läuft normal weiter, auch unterwegs Angelegtes.
- **Währenddessen** (`pausiert` in `collect_today.py`) fehlt Pausiertes sofort in Heute, Planen, Morgen planen, Siri, Mitteilungen und Icon-Zahl. In „Alle“ steht es gedimmt in der Gruppe „Pausiert“ (Feld `pausiert` der API), mit Koffer für Urlaub oder Flugzeug für Reise. Heute zeigt einen Hinweis, auch schon vor dem Start.
- **In der ersten Nacht danach** rückt `auszeit_beenden` das Pausierte nach hinten, das bis zum letzten Tag fällig war. Intervall-Aufgaben rücken um die freien Tage, Wochentagsregeln auf den ersten passenden Wochentag danach. Monatsregeln bleiben und stehen danach höchstens einmal überfällig da. Deadlines einmaliger Aufgaben bleiben, das sind echte Termine. Danach wird die Auszeit aus dem Profil gelöscht.
- **Früher zurück:** „Beenden“ verschiebt sofort um die wirklich freien Tage. Vor oder am ersten Tag wird die Auszeit nur gelöscht.

### Benachrichtigungen

Jeder Bereich meldet sich selbst, immer nur mit einem kurzen Titel ohne weiteren Text und nie mit Emojis. Gibt es nichts zu sagen, kommt nichts.

| Bereich | Wann | Titel |
|---|---|---|
| To-Do morgens | `morgens_um`, Standard 7:30 | „3 wichtige To-dos“: ASAP auf heute und Deadlines bis heute, Arbeit nur werktags |
| To-Do abends | `abend_ab`, Standard 18:00, auch der Beginn der Abend-To-dos | „Noch 4 To-dos · 25 min“: alles offene Private von heute |
| Freizeit, Dates | 18:00 am 1., 7., 14., 17., 20. und ab dem 23. täglich, solange Dates offen sind | „Noch 3 Dates · 14 Tage“ |
| Freizeit, Events und Gutscheine | 18:00, 7 und 1 Tag vorher, Gutscheine auch 30 | „Morgen: Lesung“, „Massage: noch 7 Tage“ |
| Freizeit, Retro | 18:00 am ersten Tag und dann alle drei Tage an alle, die noch nicht ausgefüllt haben. Ist einer fertig, sofort und einmal je Runde an den anderen; sind beide fertig, sofort an beide | „Zeit für eure Retro“, „Deine Retro ist noch offen“, „Judith ist fertig mit der Retro“, „Eure Retro ist bereit“ |
| Freizeit, Kino & TV | 9:00 | „Heute neu: Severance“, bei mehreren die Zahl |
| Einkauf | gesammelt 30 Minuten, nachdem der andere Essen plant oder kocht | „Judith: 2 Essen geplant“, bei beidem „Judith: 3 Neuigkeiten“ |
| Freizeit, Aktionen des anderen | ebenso bei gemeinsamen Filmen und geplanten Dates | „Judith: Date geplant“ |
| Anmeldung, AWS-Kosten | sofort, nicht abschaltbar | „Neue Anmeldung um 14:05“, „AWS-Kosten zu hoch“ |

Jeder Bereich hat genau einen Schalter, er steht in den Einstellungen dieses Bereichs. Schalter und Uhrzeiten gelten für alle Geräte, Push selbst wird pro Gerät aktiviert. Abhaken am Mac oder per Siri löst keine Mitteilung aus. Was wegen Urlaub oder Reise pausiert, fehlt in den Zahlen. iOS zeigt den App-Namen selbst an („… from Quarto“), deshalb steht im Titel nicht noch einmal „Quarto“. Ein Tipp öffnet die passende Seite.

### Kino & TV

Eigene Seite für Filme und Serien, die man sehen will. Sie ist bewusst getrennt von den Aufgaben: kein Budget, kein Collector.

- **Hinzufügen:** Oben suchen, TMDB liefert Treffer mit Jahr und Typ. Ein Film wird direkt hinzugefügt. Bei einer Serie wählt man die Staffel, die nächste kommende ist vorausgewählt. Läuft die Serie noch, gibt es zusätzlich die nächste Staffel als „angekündigt“, auch wenn TMDB sie noch nicht kennt. Sie steht dann unter Termin offen, bis die Prüfung ein Datum findet.
- **Release-Infos** (`media.py`): Bei Filmen zählen die deutschen Einträge von TMDB: regulärer Kinostart (Typ 3, nur ohne ihn der begrenzte Start Typ 2 wie Previews) und digitaler Start (Typ 4). Gibt es keinen deutschen Eintrag, ist der Termin offen. Das weltweite Datum wird bewusst nicht genommen, weil der Film hier dann noch gar nicht läuft. Läuft der Film schon bei einem Streamingdienst, steht der Dienst da, sonst „Kino ab …“. Bei Staffeln das Startdatum der Staffel und die Dienste der Serie in Deutschland. Das Datum ist meist der weltweite Start, deshalb steht bei kommenden Staffeln „voraussichtlich“. Die Streaming-Infos stammen bei TMDB von JustWatch und umfassen auch die Mediatheken von ARD, ZDF und Arte. Kauf und Leihe zählen nicht, „with Ads“-Varianten werden mit dem Dienst zusammengefasst, Amazon-Channels wie „Apple TV Amazon Channel“ auch nicht, weil sie nur denselben Dienst über Amazon anbieten. Die Dienste werden sortiert: erst die eigenen Abos (HBO Max, Netflix, Prime Video, Disney+, Apple TV+, Paramount+, Mediatheken), WOW/Sky zuletzt. Laufende HBO-Serien wie House of the Dragon oder The Last of Us gibt es seit dem HBO-Max-Start im Januar 2026 oft bei beiden. Angezeigt werden bis zu drei Dienste.
- **Listen:** Oben die Reiter „Gemeinsam“ und „Meine“. Gemeinsam sehen alle mit Kino-Recht (David und Judith), die eigene Liste nur ihre Person. Gesucht und hinzugefügt wird in die offene Liste, im Dialog eines Titels lässt er sich in die andere verschieben.
- **Gruppen:** Jetzt verfügbar (Dienst als Pille), Demnächst (nach Datum), Termin offen, als Poster-Raster. Ein Tipp auf ein Poster öffnet Geschaut, Verschieben und Entfernen.
- **Bewerten**: 1 bis 3 Herzen, gebrochenes Herz = abgebrochen, dazu das Schaujahr (‹ 2026 ›). Jede Person bewertet selbst, auch Gemeinsames. Abhaken in Gemeinsam nimmt den Titel für beide von der Liste, bei der anderen Person steht er dann unter „Noch bewerten“. Im Dialog stehen die Herzen der anderen. Bewertet wird je Staffel.
- **Geschaut** steht als Jahre unten; die Jahresseite zeigt das Regal nach Herzen (plus „Noch ohne Herzen“), gemeinsam Geschautes mit Paar-Symbol. Ab Januar des Folgejahres gibt es den Jahresrückblick als Story (`Rueckblick` in `Rueckblick.tsx`): Filme und Staffeln, davon gemeinsam, dann je Herzen-Stufe die Poster. Abgebrochenes zählt nicht als geschaut.
- Vorschläge gibt es nicht mehr (David wollte sie nicht).
- **Automatische Prüfung** (`scheduled_handler`, täglich 9 Uhr):
  - Jeden Tag kommt eine Mitteilung für alles Ungeschaute, das heute erscheint, etwa „Heute neu: Severance“. Die gemeinsame Liste meldet sich bei allen mit Kino-Recht, die eigene nur bei ihrer Person.
  - Freitags werden zusätzlich alle ungeschauten Einträge neu bei TMDB abgefragt. Hat sich ein Termin verschoben, ist ein angekündigter Termin dazugekommen oder läuft etwas jetzt bei einem Dienst, steht das mit in der Mitteilung („Neuer Termin: House of the Dragon“, „Jetzt verfügbar: …“, bei mehreren nur die Zahl).
  - Gibt es nichts zu melden, kommt nichts. Ein Tipp auf die Mitteilung öffnet Kino & TV.

### Fortschritt

Heute hat keinen Fortschrittsbalken mehr. Neben dem Datum steht klein, wie viel erledigt ist, etwa `So. 29. Nov. · 3 von 7`: erledigt von allem, was heute ansteht, Privat und (werktags) Arbeit. Kommt eine Aufgabe dazu oder fällt weg, ändert sich die Gesamtzahl. Heute Erledigtes bleibt unter den offenen stehen, mit einem kleinen grünen Häkchen statt Kästchen und leicht gedämpftem Text, nicht durchgestrichen, auch einmalige, die direkt aus Einmalig abgehakt wurden. Dafür legt `set_done` pro Haken ein Item `SK = DONE#<datum>#<task-id>` mit Name, Kontext und dem Stand vor dem Abhaken an, `GET /user/{userId}/tasks/done` liefert die von heute, `PATCH .../task/{taskId}/done` mit `{"undone": true}` öffnet sie wieder (Tipp auf den Haken, nicht bei Planta), und der Collector löscht nachts ältere. Einmalig ist eingeklappt, solange Heute noch Offenes hat, und klappt auf, wenn alles erledigt ist; klappt man es selbst auf oder zu, bleibt es bis zum nächsten Laden so. Auf dem Handy (Touch ohne Hover) fehlen die Punkte an den Zeilen, das Menü öffnet sich per Wischen nach links. Eine einmalige Aufgabe nach rechts wischen holt sie auf heute, ein grüner Rand zeigt das beim Wischen an. Im Menü einer Einmalig-Aufgabe setzt „Deadline“ das Datum nachträglich über einen Kalender, „Entfernen“ löscht es wieder. Langes Drücken bleibt fürs Verschieben; während des Ziehens ist die Erledigt-Liste ausgeblendet, damit Einmalig direkt unter den offenen Aufgaben liegt. Auf dem Mac bleiben die Punkte.

`done_minutes` im Profil zählt die erledigten privaten Minuten pro Tag und liefert den erledigten Teil des Balkens. Die App zählt beim Abhaken lokal mit, damit der Balken sofort reagiert.

### Bedarf

Die Konto-Seite rechnet aus, wie viele Minuten pro Tag die wiederkehrenden privaten Aufgaben im Schnitt brauchen: Summe aus Dauer geteilt durch Rhythmus in Tagen. Wochentage zählen als 7 Tage, Monatsregeln als 30,44. Spontane, langfristige und einmalige Aufgaben zählen nicht mit.

Liegt der Bedarf über dem Tageslimit, wächst der Rückstand zwangsläufig. Dann wird die Zahl orange, und ein Link setzt das Limit auf den aufgerundeten Bedarf. Darunter stehen die acht teuersten Aufgaben, bei denen ein längerer Rhythmus am meisten bringt. Die Berechnung läuft komplett im Frontend auf Basis von `GET /tasks`.

## Collector

`collect_today.py`, Funktion `collect_for_user(user_id, nightly)`. Er läuft nachts für alle Nutzer (`nightly = True`) und auf Anfrage über `PATCH /tasks/today` für einen Nutzer (`nightly = False`).

### Ablauf

1. **Budget:** Nachts werden die offenen privaten Minuten von gestern gezählt: `today = 1`, nicht spontan, nicht langfristig. Daraus wird das neue Budget berechnet und gespeichert. Tagsüber wird das gespeicherte Budget nur gelesen.
2. **Aufräumen:** Nachts werden Kopien von Evergreens gelöscht, die per „Nicht heute“ ohne Termin von Heute genommen wurden. Ist ein Urlaub oder eine Reise vorbei, rückt das Pausierte, siehe [Urlaub und Reisen](#urlaub-und-reisen).
3. **Fällige private Aufgaben:** nicht spontan, nicht langfristig, mit `due_date <= heute`.
4. **Auswahl privat**, in zwei Durchgängen:
   - **Festhängende zuerst:** Eine Aufgabe hängt fest, wenn sie um ihren eigenen Rhythmus überfällig ist, höchstens aber 7 Tage. Bei „alle 2 Tage“ reichen also 2 Tage, bei „alle 21 Tage“ 7 Tage. Sie werden nach relativem Rückstand sortiert (überfällige Tage geteilt durch Rhythmus). Die erste kommt immer rein, auch wenn sie allein das Budget füllt, die weiteren nur, wenn sie noch passen. Ohne diesen Durchgang kämen große Aufgaben mit niedriger Priorität nie dran, weil kleinere oder wichtigere fast immer vorher das Budget belegen.
   - **Dauer 0:** Fällige Aufgaben mit Dauer 0 kommen immer auf Heute, auch wenn das Budget schon voll ist. Das ist für Dinge gedacht, die am Fälligkeitstag auf jeden Fall dran sein sollen, aber keine Zeit im Budget brauchen.
   - **Dann der Rest:** sortiert nach Priorität, Fälligkeit und Rhythmus (kurzer Rhythmus zuerst). Jede Aufgabe, die noch ins Budget passt, kommt rein. Danach wird weitergesucht, sodass kleine Aufgaben übrige Minuten auffüllen.
5. **Urlaub und Reisen:** Was gerade pausiert, wird nicht ausgewählt.
6. **Arbeit:** an Werktagen alle fälligen Arbeitsaufgaben, ohne Budget.
7. **Deadlines:** einmalige Aufgaben am Tag der Deadline oder danach. Private immer, Arbeit nur an Werktagen (freitags auch fürs Wochenende), beide ohne Budget.
8. **Schreiben:** Für jede nicht spontane Aufgabe wird `today` auf 1 oder 0 gesetzt, aber nur wenn sich der Wert ändert. Spontane behalten ihr `today`.

Rückgabe: Anzahl ausgewählter Aufgaben, verplante Minuten, Budget, Anzahl Arbeit und Deadline.

### Was der Collector bewusst nicht tut

- Er verschiebt keine Fälligkeiten. Eine überfällige Aufgabe bleibt überfällig, bis sie erledigt oder verschoben ist. Rückstand soll sichtbar bleiben.
- Er rührt manuelle Änderungen bis zur nächsten Nacht nicht an, solange niemand `PATCH /tasks/today` aufruft. Wer tagsüber eine Aufgabe auf heute zieht, behält sie.

## Frontend

React 18 mit TypeScript und Vite in `web/src/todo/`, SortableJS fürs Ziehen, Icons von Bootstrap Icons, Schrift Geist und Geist Mono, alles per npm gebündelt und von der eigenen Adresse ausgeliefert. Die React-Version ist eine 1:1-Übernahme der früheren jQuery-App (`todo/frontend/`, abgebaut); die folgenden Abschnitte beschreiben das Verhalten, das beide teilen.

### Design „Dicht & dunkel“

Inspiriert von Linear und Raycast: dunkler Hintergrund, dichte Zeilen, Zahlen in Monospace, Farbe nur als Signal.

| Rolle | Farbe |
|---|---|
| Hintergrund | `#0D0E10` |
| Seitenleiste | `#0A0B0C` |
| Flächen | `#15161A`, `#17181B` |
| Rahmen | `#24262A` |
| Text | `#E7E8EB` |
| gedämpft | `#9A9DA5`, `#82868F` (mind. 4,5:1 Kontrast), Kästchenrahmen `#666A73` |
| Akzent, erledigt, Fortschritt | `#4ADE80` |
| Deadline bald | `#F08C5A` |

Alle Werte stehen als CSS-Variablen in `:root`.

Jeder Bereich hat seine eigene Akzentfarbe, passend zum Verlauf im Logo: To-Do blau-lila `#7B6CF6`, Einkauf gold-orange `#FFA84D`, Finanzen pink `#EC4FA8`. Die Shell setzt dafür `data-area` am `<html>`, `styles.css` tauscht `--accent`. Plus und „im Soll“ bleiben überall grün (`--good`).

- **Logo:** Diagonaler Verlauf durch die drei Bereichsfarben (blau-lila, pink, gold-orange), Stimmung wie GTA VI. Alle Icons, Favicon und Startbilder sind daraus erzeugt.
- **Startbild:** `web/public/splash/` hat ein dunkles Startbild mit Logo pro iPhone-Größe (`apple-touch-startup-image`), `index.html` zeigt dasselbe Bild, bis React steht.
- **Gemeinsame Regeln:** `web/src/regeln.css` legt für alle Seiten fest, wie Seitenkopf, Zwischenüberschriften, Listen, „Hinzufügen“, Knöpfe und Haken aussehen. Schriftgrößen und Rundungen nur über `--fs-*` und `--r-*` (neon.css).
- **Logo oben:** Tippen auf Logo oder Seitentitel (Kopfzeile am iPhone, Seitenleiste am Mac) führt immer zur Startseite des aktuellen Bereichs, schließt Offenes und scrollt nach oben (`goHome` in `web/src/Shell.tsx`).
- **Übergänge:** Bereichswechsel blenden mit der View Transitions API über (`web/src/motion.ts`), Tab- und Seitenleiste bleiben stehen. Bei „Bewegung reduzieren“ ohne Animation.
- **Laden und leer:** Platzhalter-Zeilen statt „Lädt …“ und leere Zustände mit Symbol und Hinweis (`web/src/ui.tsx`).

### Layout

- **iPhone (unter 900 px):** oben eine Umschaltleiste Heute / Alle / Kino und ein Konto-Knopf, darunter Budgetzeile, die Liste, die einklappbare Einmalig-Liste und ganz unten die Evergreen-Chips (nur Heute). Zeilen sind 44 px hoch, Eingabefelder nutzen 16 px Schrift, damit Safari nicht zoomt. Safe-Area-Abstände für Notch und Home-Indicator sind eingerechnet.
- **Mac (ab 900 px):** links eine Seitenleiste mit Navigation, Zählern, Budget und Konto. Rechts Heute und Einmalig nebeneinander, Einmalig als eigenes Panel. Zeilen sind 40 px hoch, „⋯“ und Griff erscheinen beim Überfahren, Unteraufgaben stehen in zwei Spalten.

### Ansichten

- **Heute:** private und (werktags) Arbeitsaufgaben mit `today = 1` in einer Liste, Arbeit mit gedämpft blauem Text, darunter bzw. daneben Einmalig ebenso, ganz unten die Evergreen-Chips. Einen eigenen Tab Arbeit gibt es nicht mehr.
- **Alle:** alle nicht langfristigen Aufgaben eines Kontexts mit Fälligkeit, Rhythmus, Dauer und Prioritätspunkt, gruppiert in Überfällig, Heute, Zukünftig (startet eingeklappt, enthält auch Aufgaben ohne Termin) und Pausiert. Überfälliges hat hier und in Heute nur ein farbiges Datum, die Karte bleibt wie alle anderen. Der Umschalter Privat/Arbeit wird gemerkt. Darunter folgt die Sektion Evergreens des gewählten Kontexts mit eigenem Eingabefeld. Menü: Heute, Bearbeiten, Löschen; ein Tipp auf den Namen öffnet Bearbeiten.
- **Einstellungen:** in jedem Bereich eine kurze Liste mit dem aktuellen Wert je Zeile, jedes Thema auf eigener Unterseite (`#/todo/konto/zeit`). Bausteine in `web/src/Einstellungsliste.tsx`. Änderungen speichern sofort und der Reihe nach (`SofortSpeicher`), scheitert das Speichern, steht wieder der alte Wert da.

Die Ansicht steht im URL-Hash (`#heute`, `#arbeit`, `#alle`, `#konto`), ein Reload bleibt also auf derselben Seite.

### Optimistic UI und Cache

Jede Liste liegt im `localStorage` unter `quarto_<ansicht>_<kontext>_<userId>`, das Profil unter `quarto_profile_<userId>`.

1. Beim Öffnen einer Ansicht wird sofort der Cache gezeichnet.
2. Parallel kommt der aktuelle Stand vom Server. Weicht er ab, wird neu gezeichnet und der Cache ersetzt.
3. Jede Aktion ändert zuerst Cache und Oberfläche: Die Zeile verschwindet, die Minuten zählen zum Fortschritt, die Reihenfolge ändert sich. Erst dann geht der Request raus. Nach Abschluss wird neu geladen, bei Fehlern gibt es einen Hinweis.
4. Neue To-dos aus den Schnellfeldern bekommen eine temporäre ID `tmp-…` und erscheinen sofort. Bis der Server antwortet, lassen sie sich nicht abhaken.

### Sync zwischen Geräten

Es gibt keine Push-Verbindung, stattdessen wird neu geladen:

- wenn die App aus dem Hintergrund zurückkommt (`visibilitychange`) oder das Fenster den Fokus bekommt
- alle 60 Sekunden, solange die App sichtbar ist

`safeRefresh` überspringt das Neuladen, solange ein Menü oder Dialog offen ist, gerade gezogen wird oder in einem Schnellfeld Text steht. So zerreißt der Sync nie eine laufende Eingabe.

### Zeilen

Jede Aufgabe ist eine Zeile mit Kästchen, Name, Infos rechts und „⋯“-Menü.

- **Kästchen:** Ein Tipp hakt sofort ab, das Kästchen wird grün und die Zeile gleitet raus. Spontane Aufgaben haben ein gestricheltes Kästchen.
- **Rechts:** Überfälligkeit (orange, `-4d`), Deadline-Chip (orange ab zwei Tagen vorher), Dauer (`3m`). In Alle zusätzlich Fälligkeit, Rhythmus und Prioritätspunkt. Fälligkeiten stehen gerundet in der passenden Einheit: `4d`, ab 7 Tagen `2w`, ab 30 Tagen `7m`, ab knapp 12 Monaten `1y`.
- **Neben dem Namen:** Fortschritt der Unteraufgaben (`2/9`) und ein Symbol, wenn es eine Notiz gibt.
- **Name:** Hat die Aufgabe Unteraufgaben oder Notiz, klappt ein Tipp sie auf: Fortschrittslinie, abhakbare Unteraufgaben, Notiz mit klickbaren Links. Aufgeklappte bleiben über Neuladen hinweg offen. Ohne Details öffnet ein Tipp den Details-Dialog (Heute) bzw. den Bearbeiten-Dialog (Alle).
- **„⋯“-Menü:**
  - Heute: Nicht heute, Morgen, Nächste Woche, Details
  - Einmalig: Heute, Details, Löschen
  - Alle: Bearbeiten, Morgen, Nächste Woche, Löschen
  - Evergreens: Heute, Bearbeiten, Löschen

### Auf heute aus Alle

In Alle steht bei Serien klein unter dem Namen, wie lange das letzte Abhaken her ist („zuletzt vor 2 Wochen“), sobald es eins gibt. „Am Vortag erledigt“ zählt als gestern.

Im Menü einer Aufgabe in Alle steht „Auf heute“, bei Aufgaben, die schon auf heute stehen, „Nicht heute“. Das schaltet nur `today` um, die Fälligkeit bleibt. Wie die anderen Aktionen mit 5 Sekunden Rückgängig.

### Rückgängig

Erledigt, Nicht heute, Morgen, Nächste Woche und Auf heute wirken sofort in der Oberfläche, gehen aber erst nach 5 Sekunden an den Server. So lange zeigt ein Hinweis unten die Aktion mit „Rückgängig“ und einem ablaufenden Balken, auf dem Mac geht auch `⌘Z`. Rückgängig stellt den gespeicherten Stand von Listen und Profil wieder her, ohne dass der Server je etwas davon mitbekommt.

- Eine neue Aktion schickt eine noch offene sofort ab, es gibt immer nur eine Aktion zum Zurücknehmen.
- Wechselt die Ansicht oder geht die App in den Hintergrund, wird die offene Aktion sofort gesendet. Beim Schließen läuft das über `fetch` mit `keepalive`, damit der Request das Schließen überlebt.
- Solange eine Aktion offen ist, pausiert der Sync, sonst käme die Aufgabe vom Server kurz zurück.
- Löschen hat schon eine Rückfrage und geht sofort raus.
- Während der 5 Sekunden zeigt die Oberfläche schon das Ergebnis: Auf heute gesetzte einmalige Aufgaben stehen unten in Heute, mit „Nicht heute“ gehen einmalige zurück nach Einmalig, alles andere verschwindet aus Heute. In Alle bleibt die Zeile stehen: erledigt erscheint durchgestrichen, Morgen und Nächste Woche zeigen sofort die neue Fälligkeit.

### Einmalig: Diese Woche und Irgendwann

Einmalig ist zweigeteilt. „Diese Woche“ zeigt alles mit Termin in den nächsten 7 Tagen (auch Überfälliges) und alles, was man von Hand dorthin zieht (Feld `woche` an der Aufgabe). „Irgendwann“ hat den Rest und ist eingeklappt; beim Ziehen klappt es als Ablage auf, nach der Schnelleingabe ebenfalls. Zurück nach Irgendwann ziehen setzt `woche` wieder auf false, eine Aufgabe mit nahem Termin bleibt aber in Diese Woche. Wer beim Anlegen oder über „Deadline“ einen Termin heute oder früher setzt, bekommt die Aufgabe sofort auf Heute, nicht erst mit dem Nachtlauf (`gehoertAufHeute`, auch über Siri; Arbeit nur werktags); das Feld sagt dann „Steht auf Heute“. Auf dem Mac sind beide Blöcke immer offen.

### Morgen planen

Jeden Abend ab der Abend-Uhrzeit steht „Morgen planen“ fest ganz unten in Heute, nicht verschiebbar. Direkt darüber stehen genauso fest Phasenwechsel, Tagebuch, Bauchtagebuch und der Glücksmoment. Es öffnet eine Seite mit der Tageskarte: der Vorschlag ist genau das, was der Nachtlauf wählen würde. Darin sind die To-dos nach Morgens, Arbeit, Tagsüber (ohne Tageszeit) und Abends gruppiert. Das X nimmt etwas raus, darunter holt ein Tipp etwas dazu: „Von heute offen“, „Diese Woche“, Evergreens, „Ohne Datum“, „Irgendwann“ und Fälliges, das nicht ins Budget passt. „Neu für morgen“ steht ganz oben, legt Einmaliges an (Eingabe wie in Planen) und wählt es gleich aus. Offene Kopien eines Evergreens stehen nur unter Evergreens, nicht zusätzlich in den anderen Gruppen. Das Budget wird nur angezeigt (große Minutenzahl mit „noch 5 min Platz“), man darf darüber planen. Unter der Karte stehen die Google-Termine des Tages, ganztägige zuerst, eigene in Blau, die der anderen Person (`wer`) in Pink wie auch in Planen, mit Uhrzeit, nur zum Ansehen und ohne Einfluss aufs Budget; gibt es keine, fehlt der Abschnitt. Für den Ort aus den Einstellungen (Profilfeld `ort`) zeigt der Himmel im Kopf das Wetter des Tages (`Himmel.tsx`), über den Terminen stehen Morgens, Mittags und Abends mit Grad und Regenwahrscheinlichkeit. Regen, Schnee und Gewitter zählen ab 50 %, die Nacht zählt nicht. Der Browser holt es direkt von Open-Meteo (`wetter.ts`), weil das kostenlose Kontingent je IP gilt und Lambdas sich IPs mit anderen teilen. Ohne Ort oder bei einem Fehler fehlt beides. „Fertig“ steht ganz am Ende der Seite und schwebt nicht über den Listen. Danach zeigt der Abschluss-Bildschirm Wetter, Termine und die gewählten To-dos. Nach „Fertig“ steht unter Heute „Montag steht“ mit „Ändern“, bis 2 Uhr nachts.

Oben in Planen stehen Wetter und Termine von heute (`HeuteNoch.tsx`), nur was noch kommt: vergangene Tageszeiten und beendete Termine fallen weg, laufende bleiben bis zum Ende, ganztägige bis zum Tagesende. Ist nichts übrig, fehlt der Block.

Der Plan gilt fest, der Nachtlauf wählt nicht neu. Was nach dem Planen erledigt, verschoben oder neu angelegt wird, behandelt er wie sonst. Rausgenommenes bleibt fällig und kommt am Tag danach wieder infrage. Ohne Plan läuft alles wie bisher. Arbeit gibt es nur vor Werktagen, und Pflanzen aus Planta kommen von selbst dazu. Was am Zieltag wegen Urlaub oder Reise pausiert, fehlt; am letzten Abend rechnet der Vorschlag schon mit den verschobenen Terminen.

### Tagebuch

Jeden Abend steht das Tagebuch über dem Glücksmoment in Heute. Es fragt Feld für Feld im Vollbild, ein Tipp springt weiter, die letzte Antwort speichert. Nichts ist vorausgewählt. Die Seite „Tagebuch“ im Menü zeigt fehlende Tage zum Nachtragen, je Feld einen Balken pro Dosis (schlecht, mittel, gut), den Verlauf mit einem Kästchen je Tag, je Dosis die Häufigkeit jeder Antwort und alle Tage als Tabelle. „Als PDF teilen“ erzeugt alles als A4-PDF im Browser (`tagebuchPdf.ts`).

### Bauchtagebuch

Direkt unter dem Tagebuch, mit derselben Bedienung. Vor jeder Phase mit Hinweis steht am Vortag ein To-do „Ab morgen: …“ in Heute, den ganzen Tag und zum Abhaken. Beginnt die Phase montags, steht es schon ab Samstag da, damit man noch einkaufen kann. Die Seite im Menü zeigt die aktuelle Phase, offene Tage, je Lebensmittel die guten Tage, das PDF (`bauchtagebuchPdf.ts`, Tagesliste mit Kürzeln), alle Tage und den Plan.

- Guter Tag: Form „geformt“, Drang, Blähungen und Bauchschmerzen nicht „stark“
- Nicht gezählt: kranke Tage, Tage ohne Stuhlgang, Diät „nein“, die ersten zwei Tage jeder Phase „ohne“
- Verglichen wird der Anteil guter Tage. Verdacht: „ohne“ ist mindestens 30 Prozentpunkte besser als „normal“ (alle zusammen) und als „gegenprobe“. Unklar: nur eins von beiden. Kein Hinweis: keins. Zu wenig Daten: weniger als 2 zählbare Tage in „normal“ oder „ohne“ oder keiner in „gegenprobe“
- Info-Phasen stehen nur mit ihren guten Tagen da

### Belohnung

Beim Abhaken springt das Häkchen kurz auf, nach der letzten offenen Aufgabe von Heute geht es durch die Sterne. Solche Erfolgs-Animationen (`feiern` in `web/src/erfolg.ts`, 3 Sekunden, ein Tipp überspringt) gibt es auch nach Gekocht, Einkauf, Monatsabschluss, Sparziel, abgezahlten Schulden, Film, Geschenk, Gutschein, Retro, „Morgen planen“, neuen Einträgen in beiden Tagebüchern und wenn alle Dates des Monats geschafft sind. Ton und Vibration gibt es bewusst nicht.

Die abgehakte Karte bleibt kurz dunkel stehen und zeigt groß die freie Zeit („7 Tage frei“), in ihr schlägt ein kleiner Blitz ein. Farbe und Stärke folgen der Kombo-Stufe, wie beim Blitz in der Bildschirmmitte.

### Ersatz statt verschobener Aufgabe

Wird in Heute eine einzelne Aufgabe auf Nicht heute, Morgen oder Nächste Woche gesetzt, zeigt der Hinweis darunter bis zu zehn Aufgaben unter „Stattdessen:“, und der Balken läuft 20 statt 5 Sekunden. Vorgeschlagen wird nur, was heute oder früher fällig ist, nie etwas von morgen oder später, und ohne Zeitgrenze: Es lassen sich beliebig viele dazunehmen. Ein Tipp schickt die Verschiebung ab und holt die Aufgabe auf heute, ein zweiter nimmt sie wieder runter. Danach bleibt der Hinweis ohne Zeitlimit stehen, bis „Fertig“ kommt, und zählt mit, etwa „2 dazu · 25 min“.

`GET /user/{userId}/tasks/replacements?exclude=<id>` sucht unter den privaten Aufgaben mit Fälligkeit bis heute, die nicht auf heute stehen, ohne Einmalige, Evergreens und Spontane. Sortiert nach Priorität, dann ältestes Datum zuerst.

### Drag & Drop

SortableJS auf beiden Listen derselben Gruppe. Auf dem iPhone startet das Ziehen nach 220 ms Gedrückthalten, auf dem Mac sofort. Kästchen, Menü, Unteraufgaben und Links starten kein Ziehen.

- **Innerhalb einer Liste:** neue Ordnung aus den Nachbarn, siehe [Ordnung](#ordnung).
- **Von Einmalig nach Heute:** `today = 1`.
- **Von Heute nach Einmalig:** nur bei einmaligen Aufgaben erlaubt, `today = 0`.

In Alle ist Ziehen aus, dort wird nach Fälligkeit sortiert.

### Schnelleingabe

- **Evergreen-Chips:** ein Tipp setzt eine Kopie des Evergreens mit offenen Unteraufgaben auf heute.
- **Einmalig-Feld:** Text eingeben, Enter. Mehrere To-dos mit Komma trennen, optional mit Deadline nach `bis`:
  - `bis heute`, `bis morgen`, `bis übermorgen`
  - `bis fr` oder `bis freitag`: nächster Freitag, heute zählt mit
  - `bis 3.12.`: der nächste 3.12., liegt er in der Vergangenheit, im nächsten Jahr
  - `bis 3.12.27` oder `bis 3.12.2027`
- Ein Info-Knopf am Feld erklärt die Syntax.

### Dialoge

Formulare sind in allen Bereichen eigene Seiten (`Dialog` in `todo/dialogs.tsx`): Zurück oben links oder Zurückwischen verwirft, „Speichern“ klebt unten, „Löschen“ steht am Ende. Nur kurze Rückfragen (`small`: Löschen, Menge, Portionen, Deadline, Läden) bleiben native `<dialog>`-Popups, ein Klick auf den Hintergrund schließt sie.

- **Neue Aufgabe / Bearbeiten:** Name, Fälligkeit, Rhythmus (mit Info zur Syntax), Priorität, Dauer, Unteraufgaben (eine pro Zeile), Notiz. Bei Arbeit sind Priorität und Dauer ausgeblendet.
- **Details:** nur Unteraufgaben und Notiz, für Heute und Einmalig.
- **Löschen:** Rückfrage mit Namen.

Beim Bearbeiten der Unteraufgaben als Text behalten unveränderte Zeilen ihr Häkchen.

### Tastenkürzel (Mac)

| Taste | Wirkung |
|---|---|
| `N` oder `L` | in Heute ins Einmalig-Feld, in Alle (nur `N`) neue Aufgabe |
| `⌘Z` | letzte Aktion rückgängig, solange der Hinweis sichtbar ist |
| `Esc` | Menü, Popover und Formular schließen, Feld verlassen |

Auf Touch-Geräten sind die Tastenhinweise ausgeblendet.

### Service Worker und Manifest

`manifest.json` macht Quarto zur installierbaren Web-App (`display: standalone`). Auf dem iPhone ist das Voraussetzung für Push: Mitteilungen gibt es nur für Apps auf dem Homescreen, nicht in Safari.

`web/public/sw.js` zeigt eingehende Nachrichten als Mitteilung an, öffnet bei Tipp die App bzw. holt sie nach vorn und hält Seite und Bundles für den Start ohne Netz vor. Daten cacht er nicht, die liegen im `localStorage` der App.

Auf der Konto-Seite schaltet der Bereich „Benachrichtigungen“ Push pro Gerät ein und aus. Aktivieren fragt die Erlaubnis ab, registriert den Service Worker, abonniert beim Push-Dienst mit dem öffentlichen VAPID-Schlüssel und speichert das Abo. „Test senden“ schickt sofort an alle Geräte.

### Zahl am App-Icon

Das Icon auf dem Homescreen bzw. im Dock zeigt die Zahl offener Aufgaben von Heute, wie bei Mails. iOS erlaubt das für Web-Apps nur, wenn Mitteilungen erlaubt sind.

- **App offen:** Bei jeder Änderung der Heute-Liste setzt `updateBadge` die Zahl per `navigator.setAppBadge`, bei 0 verschwindet sie.
- **App zu:** Jede Push-Nachricht enthält `badge` mit der aktuellen Zahl, der Service Worker setzt sie beim Empfang. iOS erlaubt Web-Apps keine stillen Updates, deshalb geht das nur zusammen mit einer sichtbaren Mitteilung.
- **Änderung von außen:** Abhaken am Mac oder per Siri schickt bewusst keine Mitteilung. Die Zahl auf den anderen Geräten stimmt erst wieder mit der nächsten Mitteilung oder beim Öffnen.
- Nach dem Nachtlauf stimmt die Zahl erst mit der ersten Benachrichtigung oder beim Öffnen der App.

### Neue Versionen

Gebaute Dateien unter `/assets` tragen einen Hash im Namen. Der Service Worker (`web/public/sw.js`) holt `index.html` und `config.json` zuerst vom Netz (mit Rückfall auf den Cache nach 4 Sekunden), ein Deploy kommt also beim nächsten Öffnen an.

### PWA und Dock-App

- **iPhone:** Safari, Teilen, „Zum Home-Bildschirm“. Die Meta-Tags sorgen für Vollbild, dunkle Statusleiste und das Apple-Touch-Icon.
- **Mac:** Safari, Ablage, „Zum Dock hinzufügen“.

Homescreen- und Dock-Apps haben eigenen Speicher, getrennt von Safari. Nach dem Hinzufügen muss man sich dort einmal neu einloggen.

Ein Widget gibt es bewusst nicht: Ohne Interaktion wäre es nutzlos.

## Bedienung

Typischer Tag:

1. Morgens die App öffnen. Die Heute-Liste ist schon gefüllt, der Balken steht bei 0.
2. Aufgaben abhaken, der Balken wächst.
3. Kleinigkeiten wie Einkaufen oder Wäsche per Evergreen-Chip auf heute holen. Sie bleiben stehen, bis sie abgehakt sind.
4. Passt eine Aufgabe heute nicht: „⋯“, Morgen oder Nächste Woche.
5. Alles Einmalige ins Einmalig-Feld, bei Bedarf mit `bis …`, oder unterwegs per „Hey Siri, Quarto“. Wenn Zeit ist, auf Heute ziehen.
6. Beim Haushalt mit Kopfhörern: „Hey Siri, Quarto“ und dann „Was steht heute an?“, „Küche erledigt“ oder „Einkaufen“.

Neue wiederkehrende Aufgaben legt man in Alle an, Rhythmus und Dauer ehrlich schätzen. Die Konto-Seite zeigt danach, ob das Limit noch reicht.

## Entwicklung und Deployment

### Voraussetzungen

- Node.js und npm für CDK
- AWS CLI mit Zugriff auf das Konto, Region eu-central-1
- Python 3 (lokaler Testserver, optional `todo/backend/.venv` mit boto3 für Skripte)
- Git mit Push-Rechten auf `daviddimitrov/quarto`

### Qualität und Quality Gates

Jeder PR und jeder Push auf main läuft durch CircleCI (`.circleci/config.yml`, Deploy in `.circleci/deploy.sh`, AWS-Rolle angelegt mit `infra/setup-circleci-deploy.sh` im Repo nook). `.github/workflows/pipeline.yml` läuft nur noch wöchentlich und als Reserve von Hand. Der Branch-Schutz (`main-ruleset.json`) verlangt, dass alle Gate-Jobs grün sind, bevor gemergt werden kann. Deployt wird erst danach, nur auf main und nur, was sich geändert hat.

| Job | Prüft |
|---|---|
| Python | Ruff Lint und Format (`pyproject.toml`), pytest mit mindestens 85 % Zeilen- und Zweigabdeckung, pip-audit für Layer und Dev-Abhängigkeiten |
| Infrastruktur | `tsc --noEmit`, CDK-Tests mit Jest (`todo/backend/test`), `cdk synth` inklusive Layer-Build, `npm audit` ab high |
| Finanzen Backend | Ruff, pytest mit moto, mindestens 85 % Abdeckung |
| Web | ESLint, `tsc`, vitest mit Abdeckung, Build, `npm audit` ab high (`web/`) |
| Finanzen Infrastruktur | Ruff, Stack-Tests, `cdk synth` |
| Web Infrastruktur | Ruff, Stack-Tests, `cdk synth` (`web-infra/`) |
| CodeQL | Python, JavaScript/TypeScript, GitHub Actions, Abfragen `security-and-quality`, auch wöchentlich |
| SonarQube Cloud | ein Projekt für alles, Analyse mit Abdeckung aus den Python-Jobs und vitest, wartet auf das Quality Gate. Ohne `SONAR_TOKEN` übersprungen mit Warnung |
| Abhängigkeiten | Dependency Review auf PRs, bricht bei neuen Abhängigkeiten mit Schwachstellen ab high ab |

Dazu `.github/dependabot.yml` (wöchentlich gruppierte Updates für Actions, pip und npm). Alle Actions sind auf Commit-SHAs gepinnt, Dependabot hält sie aktuell. Die App lädt keine fremden Skripte, die Content-Security-Policy erlaubt nur die eigene Adresse.

Lokal:

```sh
pip install -r todo/backend/requirements-dev.txt
ruff check . && ruff format --check .
pytest --cov
(cd todo/backend && npx tsc --noEmit && npx jest)
```

Die Python-Tests (`todo/backend/tests`) laufen gegen DynamoDB aus moto, Push, Planta und TMDB sind gemockt, nichts geht ins Netz. `conftest.py` stellt `call(route, body, path, query)` bereit, das den Lambda-Handler wie das HTTP-API mit Cognito-Claims aufruft.

**SonarQube Cloud einrichten (einmalig):** Auf sonarcloud.io mit GitHub anmelden, das Repo importieren, unter Administration → Analysis Method die automatische Analyse ausschalten, einen Token erzeugen und als Repository-Secret `SONAR_TOKEN` hinterlegen. Projektschlüssel und Organisation stehen in `sonar-project.properties`.

### Gemeinsame App (web/)

`web/` ist die neue React-App für alle Bereiche. Eine Shell zeigt die Bereiche links in der Seitenleiste und am iPhone als Tab-Leiste unten; der Bereich steht im Hash (`#todo`, `#finanzen`). Login über den Quarto-Pool wie in Finanzen.

To-Do liegt in `web/src/todo/`. Heute: Abhaken, Unteraufgaben, Fortschritt, Erledigt-Liste, 5 Sekunden Rückgängig (auch `⌘Z`) mit „Stattdessen“-Vorschlägen, Einmalig mit Schnelleingabe und Deadline, Evergreen-Chips, Zeilenmenü (am iPhone per Wischen), Details-Dialog, Ziehen mit SortableJS (DOM wird nach dem Ziehen zurückgesetzt, die Reihenfolge kommt aus dem Store), Aufbruch-Leiste und Sync alle 60 Sekunden. Alle (`#/todo/alle`) ist ebenfalls umgezogen: Liste je Kontext mit Umschalter Privat/Arbeit (gemerkt unter `quarto.todo.<name>.allKontext`, Cache je Kontext), Dialog Neu/Bearbeiten mit Priorität, Dauer, Rhythmus, Fälligkeit und Unteraufgaben (`N` am Mac), Menü mit Auf heute/Nicht heute, Morgen, Nächste Woche und Löschen sowie die Evergreens mit eigenem Eingabefeld. Aktionen in Alle lassen die Zeile stehen (Erledigt wird bis zum Senden durchgestrichen). Kino & TV (`#/freizeit/kino`) und Geschenke stehen seit Dezember 2026 im vierten Bereich **Freizeit** (türkis, Sternchen, Startseite Date Nights); alte Links auf `#/todo/kino` usw. landen dort (`parseArea`). Der fünfte Bereich **Kinder** (`#/kinder`, koralle) hat den Steckbrief (Antippen zeigt nur an, geändert wird erst über „Bearbeiten“ im Blatt, bei Nummern über den Stift) und eigene Einstellungen (`#/kinder/einstellungen`: Kinder anlegen, umbenennen, Geburtsdatum, löschen). In To-Do bleiben Aufbruch (`#/todo/aufbruch`) und Einstellungen (`#/todo/konto`, mit Bedarf, Benachrichtigungszeiten, Planta und Siri-Schlüssel). Die App startet in To-Do Heute. Navigation wie in Finanzen: am iPhone Burger-Menü mit Heute, Alle, Aufbruch und Einstellungen, am Mac Seitenleiste mit Einstellungen unten. Mitteilungen laufen über `web/public/sw.js` (Mitteilung anzeigen, Zahl am App-Icon setzen, Tipp öffnet die App); Konto aktiviert, testet und beendet das Abo für dieses Gerät. Die Zahl am App-Icon zeigt die offenen Aufgaben von heute. Mitteilungs-Links zeigen auf `APP_URL` (Standard `https://quarto.daviddimitrov.de/`). Die To-Do-API bekommt das ID-Token (`api.py` liest `cognito:username`), die Nutzer-ID merkt sich die App unter `quarto.todo.user`, den Cache unter `quarto.todo.<name>.*`.

**Offline (To-Do):** Die App startet ohne Netz aus dem Service Worker und zeigt den letzten Stand. Änderungen kommen in eine Warteschlange (`quarto.todo.<name>.queue` im `localStorage`) und gehen der Reihe nach raus, sobald wieder Netz da ist: alle 20 Sekunden ein Versuch, sofort beim Zurückkommen in die App und beim Ereignis `online`. Solange etwas wartet, überschreibt der Stand vom Server die Anzeige nicht, und oben steht ein gedämpfter Hinweis „Offline. N Änderungen warten.“. Beim Schließen der App wird die Warteschlange zuerst gespeichert und dann per `keepalive` gesendet; beim nächsten Start geht sie noch einmal raus. Doppeltes Senden schadet nicht: Jede Änderung trägt eine Kennung `op` (32 Hex-Zeichen). `PATCH …/done` merkt sich die letzte Kennung (`last_op`) und tut beim zweiten Mal nichts, `POST /task` gibt bei bekannter Kennung die schon angelegte Aufgabe zurück, `PATCH …/today` bekommt mit `{"today": 0|1}` das Ziel statt umzuschalten, Morgen/Nächste Woche, Bearbeiten und Löschen sind ohnehin wiederholbar. Antwortet der Server mit 404 (Aufgabe schon weg), wird die Änderung still verworfen, andere Fehler zeigen einen Hinweis. Neu angelegte To-dos behalten ihre vorläufige ID `tmp-…`, bis sie beim Server sind, und lassen sich bis dahin nicht abhaken.

Der Stack `QuartoWeb` (`web-infra/`) stellt eine CloudFront-Verteilung auf `quarto.daviddimitrov.de` bereit:

| Pfad | Ziel |
|---|---|
| `/` | S3-Bucket mit `web/dist` und `config.json` (Client-ID aus SSM) |
| `/api/todo/*` | HTTP API des To-Do-Stacks, das Präfix `/api/todo` entfernt eine CloudFront Function |
| `/api/finanzen/*` | HTTP API des Finanz-Stacks, die Lambda versteht `/api/finanzen/...` direkt |

Die Seite kommt mit einer eigenen Response-Headers-Policy: die Sicherheits-Header wie bei der verwalteten Richtlinie `SECURITY_HEADERS` und zusätzlich eine Content-Security-Policy (`CONTENT_SECURITY_POLICY` in `web-infra/stacks/web_stack.py`). Scripts kommen nur von der eigenen Adresse, Verbindungen nur zu den eigenen APIs, zu Cognito, zu S3 (Finanz-Dokumente) und zu Open-Meteo (Wetter), Bilder zusätzlich von TMDB. So kann eingeschleustes Script den Refresh-Token im `localStorage` nicht abgreifen und nirgends hinschicken. Wer eine neue externe Quelle einbindet, muss sie dort ergänzen, sonst blockiert der Browser sie (Meldung in der Konsole).

Die API-Adressen schreiben die beiden Bereichs-Stacks nach SSM (`/quarto/todo/api-host`, `/quarto/finanzen/api-host`). Das Zertifikat liegt in us-east-1 und wird per DNS in der Hosted Zone `daviddimitrov.de` bestätigt. Der Job `Deploy Web` läuft nach To-Do und Finanzen.

Lokal:

```sh
(cd web && npm ci && npx eslint . && npx tsc --noEmit && npx vitest run --coverage && npm run build)
(cd web-infra && pip install -r requirements-dev.txt && pytest)
```

### Frontend lokal testen

```sh
cd web && npm ci && VITE_API_PROXY=https://quarto.daviddimitrov.de npm run dev
```

Der Dev-Server leitet `/api` und `config.json` an die echte App weiter, Änderungen an Daten sind also echt. Deployt wird die App mit dem Job `Deploy Web`, siehe [Gemeinsame App](#gemeinsame-app-web).

### Backend deployen

Ein Push auf `main` mit Änderungen in `todo/backend/` oder an der Pipeline startet nach grünen Gates den Job `Deploy To-Do Backend`. Er meldet sich per OIDC bei AWS an, ohne gespeicherte Schlüssel, installiert die Abhängigkeiten und führt `npx cdk deploy --require-approval never` aus. Den `CryptoLayer` baut CDK dabei mit dem Python des Runners. Über „Run workflow“ in GitHub lässt sich die Pipeline auch von Hand starten, dann deployt sie alle Bereiche.

Weil der Workflow nicht nachfragt, gehen auch IAM-Änderungen ohne Bestätigung raus. Wer Backend-Änderungen merged, deployt sie also.

Einmalige Einrichtung in AWS, lokal mit Admin-Zugang:

```sh
sh todo/backend/scripts/setup-github-deploy.sh
```

Das Skript legt den OIDC-Provider für GitHub an, falls es ihn im Konto noch nicht gibt, und die Rolle `quarto-github-deploy`. Annehmen kann sie nur ein Workflow aus `main` von `daviddimitrov/quarto`, und sie darf nichts außer die Rollen übernehmen, die `cdk bootstrap` angelegt hat. Auch der Finanz-Stack wird mit dieser Rolle deployt. Das Skript lässt sich gefahrlos mehrfach ausführen.

Lokal deployen geht weiterhin:

```sh
cd todo/backend && JSII_SILENCE_WARNING_UNTESTED_NODE_VERSION=1 npx cdk deploy
```

Bei IAM-Änderungen fragt CDK lokal mit `y/n` nach. Die Ausgabe dabei nicht durch `grep` filtern, sonst sieht man die Frage nicht. Ein `cdk diff` zeigt manchmal Änderungen an der Lambda, nur weil `__pycache__` entstanden ist. Das ist harmlos.

### Collector manuell auslösen

Für alle Nutzer im Nachtmodus:

```sh
aws lambda invoke --function-name <CollectFn-Name> --region eu-central-1 /dev/stdout
```

Für den eigenen Nutzer ohne Nachtmodus geht `PATCH /user/{userId}/tasks/today` mit gültigem Token.

### Logs

CloudWatch Logs, je eine Log-Gruppe pro Lambda. Der Nachtlauf schreibt sein Ergebnis pro Nutzer als JSON ins Log.

### Hinweise für zsh

- URLs mit `;` oder `?` in Variablen oder Strings packen, sonst maskiert url-quote-magic die Zeichen.
- `!` in doppelten Anführungszeichen löst History-Expansion aus. Für JMESPath-Abfragen einfache Anführungszeichen und Backticks nehmen.
- Globs wie `--include=*.py` in Anführungszeichen setzen.

## Kosten

Bei einem Nutzer praktisch null:

| Dienst | Nutzung | Kosten |
|---|---|---|
| DynamoDB On-Demand | einige tausend Zugriffe pro Monat | Cent-Bereich, Speicher im Free Tier |
| Lambda ARM64 | wenige tausend Aufrufe | Free Tier |
| API Gateway HTTP API | Polling alle 60 s bei geöffneter App | rund 1 $ pro Million Aufrufe, im Monat Cents |
| Cognito | 1 aktiver Nutzer | Free Tier |
| EventBridge Scheduler | rund 3.000 Aufrufe im Monat | kostenlos |
| AWS Budgets, SNS | ein Budget, selten eine Meldung | kostenlos (zwei Budgets frei) |
| CloudWatch Logs | Aufbewahrung ein Monat | Free Tier |
| SSM Parameter Store | ein Standard-Parameter | kostenlos |
| Web Push | Apple und Google stellen kostenlos zu | kostenlos |
| CloudFront, S3 | die App, wenige MB im Monat | Free Tier |

Das Budget von unter 1 € im Monat wird deutlich unterschritten.

## Bekannte Grenzen und Ideen

- **Offline nur für den Alltag:** Abhaken, Verschieben, Unteraufgaben, Details, Deadline, Ziehen, Löschen, Schnelleingabe und Evergreen-Chips funktionieren ohne Netz (siehe „Offline“ unter Gemeinsame App). Der Dialog Neu/Bearbeiten, Evergreens anlegen, Kino & TV, Geschenke, Aufbruch und Einstellungen brauchen Netz.
- **Fortschritt nur privat:** Arbeit hat kein Budget und daher keinen Balken.
- **Zeitzone fest:** Backend, Collector und alle Zeitpläne rechnen in Europe/Berlin.
- **Polling statt Push:** genügt für einen Nutzer mit zwei Geräten. WebSockets würden mehr kosten als sie bringen.
- **Stack-Name:** `ElevenMinutesStack` bleibt aus historischen Gründen.
