"""Rezept-Import für Family Dinner: Link zu einer Rezeptseite oder Foto einer Kochbuchseite.

Bei einem Link lädt die Lambda die Seite selbst. Fast alle Rezeptseiten (Chefkoch, Lecker, Eat Smarter …) haben
die Rezeptdaten fertig eingebaut (schema.org/Recipe als JSON-LD). Name und Schritte kommen dann ohne KI, Claude
bringt nur die Zutaten in die festen Einheiten und ordnet sie dem Artikelkatalog zu. Ohne diese Daten bekommt
Claude den Seitentext, bei einem Foto das Bild. Der Aufruf läuft über den KI-Assistenten (ki.Importer), also
mit demselben Monatsdeckel wie die Ladenkategorien.

Gespeichert wird hier nichts: Die App zeigt das Ergebnis als Vorschau im Rezept-Editor.
"""

from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal
from typing import Any

from einkauf import logic, quick

MAX_BYTES = 3_000_000
TIMEOUT = 8
MAX_REDIRECTS = 5
MAX_TEXT = 12_000
# Fotos einer Kochbuchseite oder Screenshots einer langen Rezeptseite
MAX_IMAGES = 5
# Seite lässt keine automatischen Abrufe zu (Bot-Schutz). Das umgehen wir nicht, die App bietet Text/Screenshots an.
BLOCKED = (
    "Die Seite lässt keine automatischen Abrufe zu. Kopiere den Rezepttext von der Seite und füge ihn ins Feld "
    "„Rezepttext“ ein, oder importiere Screenshots der Seite."
)
# Wie ein Browser, sonst liefern manche Seiten nur eine Fehlerseite
USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "Version/18.0 Mobile/15E148 Safari/604.1"
)


class ImportFailed(Exception):
    """Import geht nicht, die Meldung ist für die App."""


# --------------------------------------------------------------------------- #
# Seite laden
# --------------------------------------------------------------------------- #


def normalize_url(value: Any) -> str:
    text = value.strip() if isinstance(value, str) else ""
    if text and not re.match(r"^[a-z][a-z0-9+.-]*:", text, re.IGNORECASE):
        text = f"https://{text}"
    try:
        url = logic.clean_url(text)
    except logic.InvalidInput as err:
        raise ImportFailed("Link ungültig") from err
    if not url:
        raise ImportFailed("Link fehlt")
    return url


def check_host(url: str) -> None:
    """Nur öffentliche Adressen. Sonst könnte ein Link auf Dienste im Rechenzentrum zeigen."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ImportFailed("Link ungültig")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except (socket.gaierror, UnicodeError) as err:
        raise ImportFailed("Seite nicht gefunden") from err
    for info in infos:
        if not ipaddress.ip_address(info[4][0]).is_global:
            raise ImportFailed("Diese Adresse ist nicht erlaubt")


class _Redirects(urllib.request.HTTPRedirectHandler):
    max_redirections = MAX_REDIRECTS

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: PLR0917 - Signatur von urllib
        check_host(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_Redirects)


def fetch(url: str) -> str:
    check_host(url)
    req = urllib.request.Request(  # noqa: S310 - Schema ist auf http(s) geprüft
        url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,*/*", "Accept-Language": "de-DE,de;q=0.9"}
    )
    try:
        with _opener.open(req, timeout=TIMEOUT) as res:
            raw = res.read(MAX_BYTES + 1)
            charset = res.headers.get_content_charset() or "utf-8"
    except urllib.error.HTTPError as err:
        if err.code in (401, 403, 429, 503):
            raise ImportFailed(BLOCKED) from err
        raise ImportFailed(f"Seite antwortet mit Fehler {err.code}") from err
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        raise ImportFailed("Seite nicht erreichbar") from err
    try:
        return raw[:MAX_BYTES].decode(charset, errors="replace")
    except LookupError:
        return raw[:MAX_BYTES].decode("utf-8", errors="replace")


# --------------------------------------------------------------------------- #
# Rezeptdaten (schema.org/Recipe) aus der Seite
# --------------------------------------------------------------------------- #

LD_JSON = re.compile(r"<script[^>]*application/ld\+json[^>]*>(.*?)</script>", re.IGNORECASE | re.DOTALL)
TAG = re.compile(r"<[^>]+>")


def clean_text(value: Any) -> str:
    text = " ".join(html.unescape(TAG.sub(" ", str(value or ""))).split())
    return re.sub(r" ([.,;:!?)])", r"\1", text)


def _is_recipe(node: dict[str, Any]) -> bool:
    kind = node.get("@type")
    kinds = kind if isinstance(kind, list) else [kind]
    return any(isinstance(k, str) and k.rsplit("/", 1)[-1] == "Recipe" for k in kinds)


def _find_recipe(node: Any, depth: int = 0) -> dict[str, Any] | None:
    if depth > 6:
        return None
    if isinstance(node, list):
        return next((r for n in node if (r := _find_recipe(n, depth + 1))), None)
    if not isinstance(node, dict):
        return None
    if _is_recipe(node):
        return node
    for key in ("@graph", "mainEntity", "mainEntityOfPage", "itemListElement"):
        if key in node and (found := _find_recipe(node[key], depth + 1)):
            return found
    return None


def _steps(node: Any, depth: int = 0) -> list[str]:
    """recipeInstructions: Text, Liste von Texten, HowToStep oder HowToSection mit Schritten."""
    if depth > 4:
        return []
    if isinstance(node, str):
        text = html.unescape(node)
        parts = re.split(r"\n+|<br\s*/?>|</p>|</li>", text, flags=re.IGNORECASE)
        return [t for p in parts if (t := clean_text(p))]
    if isinstance(node, list):
        return [s for n in node for s in _steps(n, depth + 1)]
    if isinstance(node, dict):
        if "itemListElement" in node:
            return _steps(node["itemListElement"], depth + 1)
        return _steps(node.get("text") or node.get("name") or "", depth + 1)
    return []


YIELD = re.compile(r"\D*?(\d+)(?:\s*(?:[-–]|bis)\s*\d+)?\s*(portion\w*|person\w*|serving\w*)?\.?", re.I)


def portions(value: Any) -> int | None:
    """Portionen aus recipeYield (4, "4 Portionen", ["4", "4 Personen"]) oder von der KI. „1 Blech“ zählt nicht."""
    for v in value if isinstance(value, list) else [value]:
        m = re.fullmatch(
            r"\D*?(\d+)(?:\s*(?:[-–]|bis)\s*\d+)?\s*(portion\w*|person\w*|serving\w*)?\.?", str(v).strip(), re.I
        )
        if m and 1 <= int(m[1]) <= logic.MAX_PORTIONS:
            return int(m[1])
    return None


def recipe_data(page: str) -> dict[str, Any] | None:
    """Name, Zutatenzeilen und Schritte, wenn die Seite ein schema.org-Rezept mit Zutaten enthält."""
    for block in LD_JSON.findall(page):
        try:
            data = json.loads(block.strip(), strict=False)
        except json.JSONDecodeError:
            continue
        node = _find_recipe(data)
        if not node:
            continue
        raw = node.get("recipeIngredient") or node.get("ingredients") or []
        lines = [t for i in (raw if isinstance(raw, list) else [raw]) if (t := clean_text(i))]
        if not lines:
            continue
        name = clean_text(node.get("name"))[: logic.MAX_NAME]
        return {
            "name": name,
            "lines": lines[: logic.MAX_INGREDIENTS],
            "steps": _steps(node.get("recipeInstructions")),
            "portions": portions(node.get("recipeYield")),
        }
    return None


def page_text(page: str) -> str:
    """Sichtbarer Text ohne Skripte, Menüs und Fußzeile, gekürzt. Für Seiten ohne Rezeptdaten."""
    title = re.search(r"<title[^>]*>(.*?)</title>", page, re.IGNORECASE | re.DOTALL)
    body = re.sub(
        r"<(head|script|style|noscript|svg|nav|footer|header|form|iframe)\b.*?</\1>", " ", page, flags=re.I | re.S
    )
    body = re.sub(r"<!--.*?-->", " ", body, flags=re.S)
    body = re.sub(r"<(br|/p|/li|/h\d|/div|/tr)[^>]*>", "\n", body, flags=re.I)
    lines = [clean_text(line) for line in TAG.sub(" ", body).split("\n")]
    text = "\n".join(line for line in lines if line)
    head = clean_text(title.group(1)) if title else ""
    return f"{head}\n{text}".strip()[:MAX_TEXT]


# --------------------------------------------------------------------------- #
# Ergebnis für die App
# --------------------------------------------------------------------------- #


def simple_ingredient(text: str) -> dict[str, Any]:
    """Ohne KI: „200 g Mehl“ geht, „1 Zwiebel(n), gewürfelt“ wird zu „Zwiebel“. Rest korrigiert man in der Vorschau."""
    text = text.replace("½", "0.5").replace("¼", "0.25").replace("¾", "0.75")
    name, qty, unit = quick.parse_item(text)
    name = re.sub(r"\((n|e|en|s)\)", "", name.split(",")[0]).strip() or text
    return {"name": name[: logic.MAX_NAME], "qty": qty, "unit": unit if qty is not None else ""}


def from_ki(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for row in rows:
        name = " ".join(str(row.get("name") or "").split())[: logic.MAX_NAME]
        if not name:
            continue
        qty = row.get("menge")
        unit = row.get("einheit")
        out.append(
            {
                "name": name,
                "qty": Decimal(str(qty)) if isinstance(qty, int | float) and qty > 0 else None,
                "unit": unit if unit in logic.UNITS and qty else "",
            }
        )
    return out


def clean_steps(steps: list[Any]) -> list[str]:
    out = [" ".join(str(s).split())[: logic.MAX_STEP] for s in steps]
    return [s for s in out if s][: logic.MAX_STEPS]
