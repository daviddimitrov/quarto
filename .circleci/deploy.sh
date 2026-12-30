#!/bin/bash
# Deployt die Bereiche, die sich seit dem letzten erfolgreichen Deploy geändert haben (Stand in SSM /ci/quarto/deployed).
# Secrets liegen in SSM /ci/quarto/*, angelegt von infra/setup-circleci-deploy.sh im Repo nook.
set -euo pipefail
export AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1
pip install -q awscli

# Temporäre AWS-Zugangsdaten per OIDC, nichts davon ausgeben
creds=$(aws sts assume-role-with-web-identity --role-arn arn:aws:iam::035192536335:role/quarto-circleci-deploy \
  --role-session-name "circleci-${CIRCLE_BUILD_NUM:-deploy}" --web-identity-token "$CIRCLE_OIDC_TOKEN_V3" \
  --duration-seconds 3600 --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text)
read -r AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN <<<"$creds"
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
export CDK_DEFAULT_ACCOUNT

param() { aws ssm get-parameter --name "/ci/quarto/$1" --with-decryption --query Parameter.Value --output text; }

head=$(git rev-parse HEAD)
last=$(param deployed)
if git merge-base --is-ancestor "$head" "$last" 2>/dev/null; then
  echo "Stand $head ist schon live"
  exit 0
fi
files=$(git diff --name-only "$last" "$head")
echo "Geändert seit $last:"
echo "$files"
has() { grep -qE "$1" <<<"$files"; }
ci='\.circleci/'

if has "^(todo/backend/|rollen\.json|$ci)"; then
  TMDB_TOKEN=$(param TMDB_TOKEN) ALERT_USERS=$(param FINANZEN_USERS)
  HAUSHALT_USER=$(param HAUSHALT_USER) QUARTO_KONTEN=$(param QUARTO_KONTEN)
  export TMDB_TOKEN ALERT_USERS HAUSHALT_USER QUARTO_KONTEN JSII_SILENCE_WARNING_UNTESTED_NODE_VERSION=1
  (cd todo/backend && npm ci && npx cdk deploy --require-approval never)
fi

cdk_py() { # Ordner mit app.py, Python-Umgebung je Bereich
  pip install -q -r "$1/requirements.txt"
  (cd "$1" && npx --yes aws-cdk@2 deploy --all --require-approval never --outputs-file cdk-outputs.json)
}
output() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]+'/cdk-outputs.json'))[sys.argv[2]][sys.argv[3]])" "$@"; }
expect_401() {
  code=$(curl -s -o /dev/null -w '%{http_code}' "$1")
  echo "$1 ohne Token: $code"
  test "$code" = 401
}

if has "^(finanzen/|web/|$ci)"; then
  FINANZEN_USERS=$(param FINANZEN_USERS)
  export FINANZEN_USERS
  # Ohne erlaubte Nutzer käme niemand mehr an die Finanzen
  test -n "$FINANZEN_USERS"
  cdk_py finanzen/infra
  url=$(output finanzen/infra Haushaltsgeld SiteUrl)
  curl -fsS "$url/config.json" >/dev/null
  expect_401 "$url/api/state"
fi
if has "^(einkauf/|rollen\.json|$ci)"; then
  cdk_py einkauf/infra
  expect_401 "https://$(output einkauf/infra QuartoEinkauf ApiHost)/api/einkauf/state"
fi
if has "^(assistent/|$ci)"; then
  cdk_py assistent/infra
fi
# Zuletzt, weil CloudFront die API-Adressen aller Bereiche aus SSM liest
if has "^(web/|web-infra/|rollen\.json|$ci)"; then
  cdk_py web-infra
  url=$(output web-infra QuartoWeb SiteUrl)
  curl -fsS "$url/config.json" >/dev/null
  for path in /api/finanzen/state /api/todo/user /api/einkauf/state; do expect_401 "$url$path"; done
fi

aws ssm put-parameter --name /ci/quarto/deployed --value "$head" --type String --overwrite >/dev/null
echo "Live: $head"
