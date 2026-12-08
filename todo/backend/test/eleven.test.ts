import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { ElevenMinutesStack, parseKonten } from '../lib/eleven-minutes-stack';

// Ohne Bundling, sonst baut jeder Testlauf den Crypto-Layer per pip
const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
const template = Template.fromStack(new ElevenMinutesStack(app, 'TestStack'));

test('Tabelle mit PK/SK bleibt beim Löschen des Stacks erhalten', () => {
  template.hasResource('AWS::DynamoDB::GlobalTable', {
    DeletionPolicy: 'Retain',
    Properties: Match.objectLike({
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
    }),
  });
});

test('Tabelle hat Point-in-Time-Recovery und Löschschutz', () => {
  template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
    Replicas: [
      Match.objectLike({
        DeletionProtectionEnabled: true,
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      }),
    ],
  });
});

test('Alle Lambdas laufen mit Python 3.13 auf ARM', () => {
  const fns = template.findResources('AWS::Lambda::Function', {
    Properties: { Runtime: 'python3.13' },
  });
  expect(Object.keys(fns).length).toBeGreaterThanOrEqual(4);
  for (const fn of Object.values(fns)) {
    expect((fn as { Properties: { Architectures: string[] } }).Properties.Architectures).toEqual(['arm64']);
  }
});

test('Zeitpläne nach deutscher Zeit, auch der Nachtlauf', () => {
  template.resourceCountIs('AWS::Scheduler::Schedule', 4);
  template.resourceCountIs('AWS::Events::Rule', 0);
  template.hasResourceProperties('AWS::Scheduler::Schedule', { ScheduleExpression: 'cron(0 3 * * ? *)' });
  template.allResourcesProperties('AWS::Scheduler::Schedule', {
    ScheduleExpressionTimezone: 'Europe/Berlin',
  });
});

test('Ohne Cognito-Authorizer nur /quick und der Connector (prüft selbst)', () => {
  const routes = template.findResources('AWS::ApiGatewayV2::Route');
  const open = Object.values(routes).filter(
    (r) => (r as { Properties: { AuthorizationType?: string } }).Properties.AuthorizationType !== 'JWT',
  );
  expect(open.map((r) => (r as { Properties: { RouteKey: string } }).Properties.RouteKey).sort()).toEqual([
    'GET /.well-known/oauth-authorization-server',
    'GET /.well-known/oauth-protected-resource',
    'GET /oauth/authorize',
    'POST /mcp',
    'POST /oauth/token',
    'POST /quick',
  ]);
});

test('Claude-Client: nur Code-Flow, openid, Callback claude.ai', () => {
  template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
    AllowedOAuthFlows: ['code'],
    AllowedOAuthScopes: ['openid'],
    CallbackURLs: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'],
    GenerateSecret: false,
  });
});

test('Pool-ID und Client-ID stehen für den Finanz-Stack in SSM', () => {
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/quarto/cognito/user-pool-id', Type: 'String' });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/quarto/cognito/web-client-id', Type: 'String' });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/quarto/todo/api-host', Type: 'String' });
});

test('Zwei-Faktor per Authenticator-App für alle, ohne SMS', () => {
  template.hasResourceProperties('AWS::Cognito::UserPool', {
    MfaConfiguration: 'ON',
    EnabledMfas: ['SOFTWARE_TOKEN_MFA'],
  });
  template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
    AuthSessionValidity: 15,
    ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_PASSWORD_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']),
  });
});

test('Passkeys mit Face ID auf der App-Domain, zählen als zwei Faktoren', () => {
  template.hasResourceProperties('AWS::Cognito::UserPool', {
    UserPoolTier: 'ESSENTIALS',
    WebAuthnRelyingPartyID: 'quarto.daviddimitrov.de',
    WebAuthnUserVerification: 'required',
    WebAuthnFactorConfiguration: 'MULTI_FACTOR_WITH_USER_VERIFICATION',
    Policies: Match.objectLike({ SignInPolicy: { AllowedFirstAuthFactors: Match.arrayWith(['PASSWORD', 'WEB_AUTHN']) } }),
  });
  template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
    ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_AUTH']),
  });
});

test('Logs der Lambdas werden nach einem Monat gelöscht', () => {
  const retention = template.findResources('Custom::LogRetention');
  expect(Object.keys(retention).length).toBeGreaterThanOrEqual(5);
  for (const r of Object.values(retention)) {
    expect((r as { Properties: { RetentionInDays: number } }).Properties.RetentionInDays).toBe(30);
  }
});

test('API ist gedrosselt, /quick besonders eng', () => {
  template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
    DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 50 },
    RouteSettings: { 'POST /quick': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 5 } },
  });
});

test('Budget von 2 $ im Monat meldet per SNS an die Push-Lambda', () => {
  template.hasResourceProperties('AWS::Budgets::Budget', {
    Budget: Match.objectLike({ BudgetLimit: { Amount: 2, Unit: 'USD' }, TimeUnit: 'MONTHLY', BudgetType: 'COST' }),
    NotificationsWithSubscribers: Match.arrayWith([
      Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'FORECASTED', Threshold: 100 }) }),
      Match.objectLike({ Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 100 }) }),
    ]),
  });
  template.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'lambda' });
  template.hasResourceProperties('AWS::Lambda::Function', { Handler: 'push.alert_handler' });
  template.hasResourceProperties('AWS::SNS::TopicPolicy', {
    PolicyDocument: Match.objectLike({
      Statement: Match.arrayWith([
        Match.objectLike({ Action: 'sns:Publish', Principal: { Service: 'budgets.amazonaws.com' } }),
      ]),
    }),
  });
});

test('Rollen aus rollen.json werden Cognito-Gruppen, die API kennt ihre Bereiche', () => {
  template.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'familie' });
  const fns = template.findResources('AWS::Lambda::Function', { Properties: { Handler: 'mcp.lambda_handler' } });
  const env = (Object.values(fns)[0] as { Properties: { Environment: { Variables: Record<string, string> } } }).Properties
    .Environment.Variables;
  expect(JSON.parse(env.ROLLEN).rollen.familie.bereiche).toContain('kino');
  expect(env).toHaveProperty('HAUSHALT_USER');
});

test('Ohne QUARTO_KONTEN legt der Stack keine Konten an', () => {
  template.resourceCountIs('Custom::AWS', 0);
});

test('Konten aus QUARTO_KONTEN: Einladung per Mail, vorhandenes Konto ist kein Fehler, Gruppe bei jedem Deploy', () => {
  process.env.QUARTO_KONTEN = 'judith:familie:judith@example.org';
  try {
    const t = Template.fromStack(new ElevenMinutesStack(new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } }), 'KontoStack'));
    t.resourceCountIs('AWS::Cognito::UserPoolUser', 0);
    const calls = Object.values(t.findResources('Custom::AWS')).map((r) => JSON.stringify((r as { Properties: object }).Properties));
    const create = calls.find((c) => c.includes('adminCreateUser'))!;
    expect(create).toContain('UsernameExistsException');
    expect(create).toContain('judith@example.org');
    expect(create).toContain('EMAIL');
    const group = calls.find((c) => c.includes('adminAddUserToGroup'))!;
    expect(group).toContain('Update');
    expect(group).toContain('familie');
  } finally {
    delete process.env.QUARTO_KONTEN;
  }
});

test('QUARTO_KONTEN wird beim Synth geprüft', () => {
  expect(parseKonten('')).toEqual([]);
  expect(parseKonten(' judith : familie : j@example.org ,')).toEqual([{ name: 'judith', rolle: 'familie', email: 'j@example.org' }]);
  expect(() => parseKonten('judith:chef:j@example.org')).toThrow('unbekannte Rolle');
  expect(() => parseKonten('judith:familie:keine-mail')).toThrow('ungültige Mail');
  expect(() => parseKonten('Ju Dith:familie:j@example.org')).toThrow('ungültiger Name');
});

test('Eine einzige Aufruf-Berechtigung für das API, am Alias statt an der Funktion (Policy-Limit 20 KB)', () => {
  const perms = Object.values(template.findResources('AWS::Lambda::Permission', { Properties: { Principal: 'apigateway.amazonaws.com' } }));
  expect(perms).toHaveLength(1);
  template.hasResourceProperties('AWS::Lambda::Alias', { Name: 'api', FunctionVersion: '$LATEST' });
});
