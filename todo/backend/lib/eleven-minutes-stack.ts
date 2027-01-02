import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as cr from 'aws-cdk-lib/custom-resources';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

/** Bereiche je Rolle (Cognito-Gruppe), eine Datei im Repo-Root für alle Bereiche der App. */
export type Rollen = { rollen: Record<string, { name: string; bereiche: string[] }> };
export const ROLLEN: Rollen = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../rollen.json'), 'utf8'));

export type Konto = { name: string; rolle: string; email: string };

/** Hochzählen, um noch nicht angemeldeten Konten die Einladung neu zu schicken (siehe onUpdate unten). */
export const EINLADUNG = '2';

/**
 * Zusätzliche Konten aus dem GitHub-Secret QUARTO_KONTEN, Format `name:rolle:mail`, mehrere mit Komma.
 * Die Adresse steht so nicht im (öffentlichen) Repo. Fehler fallen beim Synth auf, nicht erst bei Cognito.
 */
export function parseKonten(raw: string | undefined, rollen: Rollen = ROLLEN): Konto[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name, rolle, email] = entry.split(':').map((s) => s.trim());
      if (!/^[a-z][a-z0-9._-]{1,31}$/.test(name ?? '')) throw new Error(`QUARTO_KONTEN: ungültiger Name in "${name}"`);
      if (!rollen.rollen[rolle ?? '']) throw new Error(`QUARTO_KONTEN: unbekannte Rolle "${rolle}" für ${name}`);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? '')) throw new Error(`QUARTO_KONTEN: ungültige Mail für ${name}`);
      return { name, rolle, email } as Konto;
    });
}

export class ElevenMinutesStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const table = new dynamodb.TableV2(this, 'QuartoTable', {
      tableName: 'quarto',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      // Wiederherstellung bis 35 Tage zurück und kein versehentliches Löschen, ändert die Tabelle nur in place
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // cryptography für Web Push, lokal per pip für ARM64 gebaut, ohne Docker
    const cryptoLayer = new lambda.LayerVersion(this, 'CryptoLayer', {
      compatibleRuntimes: [lambda.Runtime.PYTHON_3_13],
      compatibleArchitectures: [lambda.Architecture.ARM_64],
      code: lambda.Code.fromAsset('assets/python/layer', {
        bundling: {
          image: lambda.Runtime.PYTHON_3_13.bundlingImage,
          command: ['bash', '-c', 'pip install -r requirements.txt -t /asset-output/python'],
          local: {
            tryBundle(outputDir: string) {
              execSync(
                'python3 -m pip install -q -r assets/python/layer/requirements.txt ' +
                '--platform manylinux2014_aarch64 --only-binary=:all: --python-version 3.13 ' +
                `--implementation cp -t "${outputDir}/python"`,
                { stdio: 'inherit' },
              );
              return true;
            },
          },
        },
      }),
    });

    // TMDB-Lesezugriffs-Token für Kino & TV, einmalig von Hand angelegt (siehe README)
    const tmdbToken = ssm.StringParameter.fromSecureStringParameterAttributes(this, 'Tmdb', {
      parameterName: '/quarto/tmdb',
    });

    // VAPID-Schlüssel, einmalig von Hand angelegt (siehe README)
    const vapid = ssm.StringParameter.fromSecureStringParameterAttributes(this, 'Vapid', {
      parameterName: '/quarto/vapid',
    });

    // Adresse des Apps Scripts für Google-Termine, einmalig von Hand angelegt (siehe README)
    const kalender = ssm.StringParameter.fromSecureStringParameterAttributes(this, 'GoogleKalender', {
      parameterName: '/quarto/google-kalender',
    });

    // Schlüssel des Apps Scripts für Bestellmails, einmalig von Hand angelegt (siehe README)
    const bestellmail = ssm.StringParameter.fromSecureStringParameterAttributes(this, 'Bestellmail', {
      parameterName: '/quarto/bestellmail',
    });

    const common = {
      runtime: lambda.Runtime.PYTHON_3_13,
      architecture: lambda.Architecture.ARM_64,
      code: lambda.Code.fromAsset('assets/python/_lambda/v2'),
      environment: {
        TABLE_NAME: table.tableName,
        VAPID_PARAM: '/quarto/vapid',
        TMDB_PARAM: '/quarto/tmdb',
        // Kommt beim Deploy aus dem GitHub-Secret TMDB_TOKEN, lokal per export TMDB_TOKEN=...
        TMDB_TOKEN: process.env.TMDB_TOKEN ?? '',
      },
      layers: [cryptoLayer],
      // Die Log-Gruppen gibt es schon, logRetention setzt die Aufbewahrung nachträglich (ohne Neuanlage)
      logRetention: logs.RetentionDays.ONE_MONTH,
    };

    const apiFn = new lambda.Function(this, 'ApiFn', {
      ...common,
      environment: {
        ...common.environment,
        ROLLEN: JSON.stringify(ROLLEN),
        // Hauptkonto des Haushalts: Bei ihm liegt Kino & TV, Konten mit Rolle arbeiten in dieser Liste.
        // Standard ist der erste Nutzer mit Finanzzugang.
        HAUSHALT_USER: process.env.HAUSHALT_USER || (process.env.ALERT_USERS ?? '').split(',')[0].trim(),
      },
      handler: 'api.lambda_handler',
      memorySize: 512,
      // Vorschläge fragen TMDB mehrfach ab, das HTTP-API-Limit liegt bei 30 s
      timeout: cdk.Duration.seconds(25),
    });

    const collectFn = new lambda.Function(this, 'CollectFn', {
      ...common,
      handler: 'collect_today.lambda_handler',
      memorySize: 256,
      timeout: cdk.Duration.seconds(60),
    });

    const pushFn = new lambda.Function(this, 'PushFn', {
      ...common,
      handler: 'push.lambda_handler',
      // Rechte der Rollen, für die Sammelnachricht über Aktionen des anderen
      environment: { ...common.environment, ROLLEN: JSON.stringify(ROLLEN) },
      memorySize: 256,
      timeout: cdk.Duration.seconds(60),
    });

    table.grantReadWriteData(apiFn);
    table.grantReadWriteData(collectFn);
    table.grantReadWriteData(pushFn);

    // Kino & TV: täglich Mitteilung zu heutigen Starts, freitags TMDB-Abgleich und neue Vorschläge
    const mediaFn = new lambda.Function(this, 'MediaFn', {
      ...common,
      handler: 'media.scheduled_handler',
      memorySize: 256,
      timeout: cdk.Duration.minutes(5),
    });
    table.grantReadWriteData(mediaFn);
    vapid.grantRead(apiFn);
    kalender.grantRead(apiFn);
    bestellmail.grantRead(apiFn);
    // Bestellmails liest der KI-Assistent (Stack QuartoAssistent)
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [this.formatArn({ service: 'lambda', resource: 'function', resourceName: 'quarto-assistent', arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME })],
      }),
    );
    tmdbToken.grantRead(apiFn);
    tmdbToken.grantRead(pushFn);
    vapid.grantRead(pushFn);
    vapid.grantRead(mediaFn);
    tmdbToken.grantRead(mediaFn);

    // Benachrichtigungen nach deutscher Zeit, Sommerzeit inklusive
    const schedulerRole = new iam.Role(this, 'MorningPushRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
    });
    pushFn.grantInvoke(schedulerRole);
    new scheduler.CfnSchedule(this, 'MorningPush', {
      // Alle 15 Minuten, push.py prüft die Uhrzeiten der Nutzer
      scheduleExpression: 'cron(0/15 * * * ? *)',
      scheduleExpressionTimezone: 'Europe/Berlin',
      flexibleTimeWindow: { mode: 'OFF' },
      target: { arn: pushFn.functionArn, roleArn: schedulerRole.roleArn },
    });

    mediaFn.grantInvoke(schedulerRole);
    new scheduler.CfnSchedule(this, 'MediaDaily', {
      // Täglich 9 Uhr, freitags mit TMDB-Abgleich (entscheidet media.py)
      scheduleExpression: 'cron(0 9 * * ? *)',
      scheduleExpressionTimezone: 'Europe/Berlin',
      flexibleTimeWindow: { mode: 'OFF' },
      target: { arn: mediaFn.functionArn, roleArn: schedulerRole.roleArn },
    });

    // Nachtlauf um 3 Uhr deutscher Zeit, nach der Tagesgrenze 2 Uhr, auch in der Sommerzeit
    collectFn.grantInvoke(schedulerRole);
    new scheduler.CfnSchedule(this, 'NightlyCollectSchedule', {
      scheduleExpression: 'cron(0 3 * * ? *)',
      scheduleExpressionTimezone: 'Europe/Berlin',
      flexibleTimeWindow: { mode: 'OFF' },
      target: { arn: collectFn.functionArn, roleArn: schedulerRole.roleArn },
    });

    // Kostenwarnung: AWS Budgets meldet an SNS, push.py schickt daraus eine Mitteilung aufs Handy.
    // Empfänger sind die Nutzer mit Finanzzugang (GitHub-Variable FINANZEN_USERS), ohne Mail-Einrichtung.
    // Ohne KMS-Verschlüsselung: Mit dem AWS-eigenen Schlüssel alias/aws/sns darf Budgets nicht veröffentlichen,
    // ein eigener KMS-Schlüssel kostet 1 $ im Monat, die Hälfte des Budgets. Im Topic stehen nur Kostenbeträge.
    const alertTopic = new sns.Topic(this, 'CostAlerts', { enforceSSL: true }); // NOSONAR: bewusst unverschlüsselt, siehe oben
    alertTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ['sns:Publish'],
        principals: [new iam.ServicePrincipal('budgets.amazonaws.com')],
        resources: [alertTopic.topicArn],
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    );
    const alertFn = new lambda.Function(this, 'AlertFn', {
      ...common,
      environment: { ...common.environment, ALERT_USERS: process.env.ALERT_USERS ?? '' },
      handler: 'push.alert_handler',
      memorySize: 256,
      timeout: cdk.Duration.seconds(30),
    });
    table.grantReadWriteData(alertFn);
    vapid.grantRead(alertFn);
    alertTopic.addSubscription(new subscriptions.LambdaSubscription(alertFn));
    const notify = (type: string) => ({
      notification: { comparisonOperator: 'GREATER_THAN', notificationType: type, threshold: 100, thresholdType: 'PERCENTAGE' },
      subscribers: [{ subscriptionType: 'SNS', address: alertTopic.topicArn }],
    });
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: 'quarto-monat',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        // Budgets rechnet in US-Dollar, 2 $ entsprechen etwa 2 €
        budgetLimit: { amount: 2, unit: 'USD' },
      },
      // Warnung, sobald die Prognose oder die echten Kosten des Monats über dem Limit liegen
      notificationsWithSubscribers: [notify('FORECASTED'), notify('ACTUAL')],
    });

    const userPool = new cognito.UserPool(this, 'QuartoUsers', {
      userPoolName: 'quarto',
      selfSignUpEnabled: false,
      signInAliases: { username: true },
      signInCaseSensitive: false,
      passwordPolicy: { minLength: 10, requireSymbols: false, requireUppercase: false },
      accountRecovery: cognito.AccountRecovery.NONE,
      // Zwei-Faktor für alle: Code aus einer Authenticator-App (TOTP), kein SMS. Wer noch keine App hat,
      // richtet sie beim nächsten Login ein (MFA_SETUP). Bestehende Refresh-Tokens bleiben gültig.
      mfa: cognito.Mfa.REQUIRED,
      mfaSecondFactor: { sms: false, otp: true },
      // Passkeys (Face ID, Touch ID) als Alternative zu Passwort + Code. Braucht mindestens Essentials.
      // Relying Party ist die App-Domain: Der Pool hat keine eigene Domain und keinen Managed Login.
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      signInPolicy: { allowedFirstAuthFactors: { password: true, passkey: true } },
      passkeyRelyingPartyId: 'quarto.daviddimitrov.de',
      passkeyUserVerification: cognito.PasskeyUserVerification.REQUIRED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      // Einladung für neue Konten (QUARTO_KONTEN). Cognito setzt Name und vorläufiges Passwort ein.
      userInvitation: {
        emailSubject: 'Dein Zugang zu Quarto',
        emailBody:
          'Hallo,<br><br>für dich gibt es jetzt ein Konto in Quarto.<br><br>' +
          'Name: <b>{username}</b><br>Vorläufiges Passwort: <b>{####}</b><br><br>' +
          'Öffne <a href="https://quarto.daviddimitrov.de">quarto.daviddimitrov.de</a> (am iPhone in Safari, dann ' +
          '„Zum Home-Bildschirm“), melde dich an und vergib ein eigenes Passwort. Danach richtest du einen ' +
          'Bestätigungscode ein (Passwörter-App am iPhone oder eine Authenticator-App). Das vorläufige Passwort ' +
          'gilt 7 Tage.',
      },
    });
    // Ein Passkey mit Face ID zählt selbst als zwei Faktoren (Gerät + Gesicht), deshalb kein Code danach
    (userPool.node.defaultChild as cognito.CfnUserPool).webAuthnFactorConfiguration = 'MULTI_FACTOR_WITH_USER_VERIFICATION';

    // Mitteilung an alle Geräte bei jeder Anmeldung mit Passwort (login_notice.py).
    // Fester Name, damit die Funktion sich selbst asynchron aufrufen darf, ohne zirkuläre Abhängigkeit.
    const loginNoticeName = 'quarto-login-notice';
    const loginNoticeFn = new lambda.Function(this, 'LoginNoticeFn', {
      ...common,
      functionName: loginNoticeName,
      handler: 'login_notice.lambda_handler',
      memorySize: 256,
      timeout: cdk.Duration.seconds(30),
    });
    table.grantReadWriteData(loginNoticeFn);
    vapid.grantRead(loginNoticeFn);
    loginNoticeFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [cdk.Stack.of(this).formatArn({ service: 'lambda', resource: 'function', resourceName: loginNoticeName, arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME })],
      }),
    );
    userPool.addTrigger(cognito.UserPoolOperation.POST_AUTHENTICATION, loginNoticeFn);

    // Rollen sind Cognito-Gruppen, ihre Bereiche stehen in rollen.json. Konten ohne Gruppe dürfen alles.
    const groups = new Map<string, cognito.CfnUserPoolGroup>();
    for (const [rolle, def] of Object.entries(ROLLEN.rollen)) {
      groups.set(
        rolle,
        new cognito.CfnUserPoolGroup(this, `Rolle${rolle}`, {
          userPoolId: userPool.userPoolId,
          groupName: rolle,
          description: `${def.name}: ${def.bereiche.join(', ')}`,
        }),
      );
    }
    // Konten mit Rolle. Cognito schickt beim Anlegen die Einladung per Mail. Verschwindet ein Eintrag aus
    // QUARTO_KONTEN, bleiben Konto und Gruppe erhalten: Sonst würde ein Deploy ohne Secret Konten löschen oder,
    // schlimmer, die Gruppe entfernen und damit alles freigeben.
    for (const konto of parseKonten(process.env.QUARTO_KONTEN)) {
      // Über die Cognito-API statt CfnUserPoolUser: Ein Konto, das es schon gibt (etwa aus einem abgebrochenen
      // Deploy übrig, oder von Hand angelegt), ist kein Fehler. Gelöscht wird nie etwas.
      const pool = { UserPoolId: userPool.userPoolId, Username: konto.name };
      const user = new cr.AwsCustomResource(this, `Konto${konto.name}`, {
        onCreate: {
          service: 'CognitoIdentityServiceProvider',
          action: 'adminCreateUser',
          parameters: {
            ...pool,
            DesiredDeliveryMediums: ['EMAIL'],
            UserAttributes: [
              { Name: 'email', Value: konto.email },
              { Name: 'email_verified', Value: 'true' },
            ],
          },
          physicalResourceId: cr.PhysicalResourceId.of(`konto-${konto.name}`),
          ignoreErrorCodesMatching: 'UsernameExistsException',
          outputPaths: ['User.Username'],
        },
        // Einladung neu schicken (vorläufiges Passwort abgelaufen): EINLADUNG hochzählen, der nächste Deploy
        // schickt allen noch nicht angemeldeten Konten eine neue Mail. Wer schon angemeldet ist, bekommt nichts.
        onUpdate: {
          service: 'CognitoIdentityServiceProvider',
          action: 'adminCreateUser',
          parameters: { ...pool, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'], ClientMetadata: { einladung: EINLADUNG } },
          physicalResourceId: cr.PhysicalResourceId.of(`konto-${konto.name}`),
          ignoreErrorCodesMatching: 'UnsupportedUserStateException|UserNotFoundException',
        },
        policy: cr.AwsCustomResourcePolicy.fromSdkCalls({ resources: [userPool.userPoolArn] }),
        installLatestAwsSdk: false,
      });
      // Gruppe bei jedem Deploy setzen (idempotent). Ohne Gruppe dürfte das Konto alles.
      const addToGroup = {
        service: 'CognitoIdentityServiceProvider',
        action: 'adminAddUserToGroup',
        parameters: { ...pool, GroupName: konto.rolle },
        physicalResourceId: cr.PhysicalResourceId.of(`konto-${konto.name}-${konto.rolle}`),
      };
      const member = new cr.AwsCustomResource(this, `Konto${konto.name}Rolle`, {
        onCreate: addToGroup,
        onUpdate: addToGroup,
        policy: cr.AwsCustomResourcePolicy.fromSdkCalls({ resources: [userPool.userPoolArn] }),
        installLatestAwsSdk: false,
      });
      member.node.addDependency(user);
      member.node.addDependency(groups.get(konto.rolle)!);
    }

    const webClient = userPool.addClient('QuartoWeb', {
      // user: USER_AUTH für die Anmeldung mit Passkey
      authFlows: { userPassword: true, user: true },
      generateSecret: false,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(365),
      // Zeit zwischen Passwort und Code bzw. für das Einrichten der Authenticator-App (Standard 3 Minuten)
      authSessionValidity: cdk.Duration.minutes(15),
    });

    // Für den Finanz-Stack: Er prüft Tokens aus diesem Pool und liest die Werte beim Deploy aus SSM
    new ssm.StringParameter(this, 'UserPoolIdParam', {
      parameterName: '/quarto/cognito/user-pool-id',
      stringValue: userPool.userPoolId,
    });
    new ssm.StringParameter(this, 'WebClientIdParam', {
      parameterName: '/quarto/cognito/web-client-id',
      stringValue: webClient.userPoolClientId,
    });

    const authorizer = new HttpJwtAuthorizer('CognitoAuthorizer', 'https:' + '//cognito-idp.' + this.region + '.amazonaws.com/' + userPool.userPoolId, {
      jwtAudience: [webClient.userPoolClientId],
    });

    // Ohne CORS: Die App ruft die API über CloudFront unter derselben Adresse auf (/api/todo), Siri braucht keins
    const api = new apigw.HttpApi(this, 'QuartoApi');

    // Eine Berechtigung für das ganze API statt einer je Route: Die Ressourcen-Policy einer Lambda darf höchstens
    // 20 KB groß sein, mit ~50 Routen war sie voll (Deploy der Geschenke scheiterte daran). Mit
    // scopePermissionToRoute: false legt CDK eine Berechtigung für alle Routen an. Die Routen rufen den Alias „api“
    // auf, damit sie in einer eigenen, leeren Policy landet; die alten Einträge an der Funktion löscht CloudFormation.
    const apiAlias = new lambda.Alias(this, 'ApiAlias', { aliasName: 'api', version: apiFn.latestVersion });
    const integration = new HttpLambdaIntegration('ApiIntegration', apiAlias, { scopePermissionToRoute: false });
    const M = apigw.HttpMethod;
    const routes: [string, apigw.HttpMethod[]][] = [
      ['/user', [M.GET]],
      ['/user/{userId}/profile', [M.GET, M.PUT]],
      ['/user/{userId}/quick-key', [M.POST]],
      ['/push/key', [M.GET]],
      ['/user/{userId}/push', [M.POST, M.DELETE]],
      ['/user/{userId}/push/test', [M.POST]],
      ['/user/{userId}/push/settings', [M.GET, M.PUT]],
      ['/user/{userId}/redistribute', [M.POST]],
      ['/user/{userId}/tasks/replacements', [M.GET]],
      ['/user/{userId}/tasks/done', [M.GET]],
      ['/user/{userId}/bestellungen', [M.GET]],
      ['/user/{userId}/bestellungen/{bestellId}', [M.PUT]],
      ['/user/{userId}/aufbruch', [M.GET, M.PUT, M.DELETE]],
      ['/user/{userId}/aufbruch/steps', [M.PUT]],
      ['/user/{userId}/tickets', [M.GET, M.POST]],
      ['/user/{userId}/tickets/{ticketId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/gluecksmomente', [M.GET]],
      ['/user/{userId}/gluecksmomente/{datum}', [M.PUT]],
      ['/user/{userId}/tagebuch', [M.GET, M.PUT]],
      ['/user/{userId}/tagebuch/{datum}', [M.PUT]],
      ['/user/{userId}/bauchtagebuch', [M.GET, M.PUT]],
      ['/user/{userId}/auszeit', [M.PUT]],
      ['/user/{userId}/bauchtagebuch/{datum}', [M.PUT]],
      ['/user/{userId}/morgen', [M.GET, M.PUT]],
      ['/user/{userId}/morgen/termine', [M.GET]],
      ['/user/{userId}/dates', [M.GET]],
      ['/user/{userId}/fitness', [M.GET]],
      ['/user/{userId}/fitness/plan', [M.PUT]],
      ['/user/{userId}/fitness/trainings/{start}', [M.PUT, M.DELETE]],
      ['/user/{userId}/retro', [M.GET, M.PUT]],
      ['/user/{userId}/retro/antworten', [M.PUT]],
      ['/user/{userId}/retro/gespraech', [M.PUT]],
      ['/user/{userId}/dates/punkte/{punkt}', [M.PUT]],
      ['/user/{userId}/dates/events', [M.POST]],
      ['/user/{userId}/dates/events/{eventId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/kinder', [M.GET, M.POST]],
      ['/user/{userId}/kinder/{kindId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/kinder/kontakte', [M.POST]],
      ['/user/{userId}/kinder/kontakte/{kontaktId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/geschenke', [M.GET]],
      ['/user/{userId}/geschenke/personen', [M.POST]],
      ['/user/{userId}/geschenke/personen/{personId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/geschenke/personen/{personId}/ideen', [M.POST]],
      ['/user/{userId}/geschenke/personen/{personId}/ideen/{ideaId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/geschenke/termine', [M.POST]],
      ['/user/{userId}/geschenke/termine/{terminId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/planta', [M.POST, M.DELETE]],
      ['/user/{userId}/planta/sync', [M.POST]],
      ['/media/search', [M.GET]],
      ['/media/tv/{tmdbId}/seasons', [M.GET]],
      ['/user/{userId}/media', [M.GET, M.POST]],
      ['/user/{userId}/media/{mediaId}', [M.PUT, M.DELETE]],
      ['/user/{userId}/media/{mediaId}/watched', [M.PATCH]],
      ['/user/{userId}/tasks', [M.GET]],
      ['/user/{userId}/tasks/today', [M.GET, M.PATCH]],
      ['/user/{userId}/tasks/long', [M.GET]],
      ['/task', [M.POST]],
      ['/user/{userId}/task/{taskId}', [M.GET, M.PUT, M.DELETE]],
      ['/user/{userId}/task/{taskId}/done', [M.PATCH]],
      ['/user/{userId}/task/{taskId}/today', [M.PATCH]],
      ['/user/{userId}/task/{taskId}/tomorrow', [M.PATCH]],
      ['/user/{userId}/task/{taskId}/next-week', [M.PATCH]],
    ];
    for (const [path, methods] of routes) {
      api.addRoutes({ path, methods, integration, authorizer });
    }

    // Siri-Kurzbefehl: ohne Cognito, geprüft wird ein eigener Schlüssel in api.py
    const [quickRoute] = api.addRoutes({ path: '/quick', methods: [M.POST], integration });
    // Bestellmails vom Apps Script, ebenso mit eigenem Schlüssel
    const [mailRoute] = api.addRoutes({ path: '/bestellmail', methods: [M.POST], integration });

    // Drosselung: genug für Polling, mehrere Geräte und schnelles Abhaken, aber Missbrauch kostet kein Geld
    const stage = api.defaultStage!.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 20, throttlingBurstLimit: 50 };
    // Die Zugänge ohne Cognito bekommen ein enges Limit: Ein Kurzbefehl braucht einen Aufruf, das Skript schickt nacheinander
    // RouteSettings ist in CloudFormation eine freie Map, daher Schlüssel wie im Template
    const eng = { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 5 };
    stage.routeSettings = { 'POST /quick': eng, 'POST /bestellmail': eng };
    stage.node.addDependency(quickRoute, mailRoute);

    // Für CloudFront im Stack QuartoWeb (/api/todo/*)
    new ssm.StringParameter(this, 'ApiHostParam', {
      parameterName: '/quarto/todo/api-host',
      stringValue: `${api.apiId}.execute-api.${this.region}.amazonaws.com`,
    });

    new cdk.CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });

    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: webClient.userPoolClientId });
  }
}
