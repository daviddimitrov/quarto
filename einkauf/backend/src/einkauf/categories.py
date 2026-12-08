"""Ladenkategorien für die Einkaufsliste: Reihenfolge wie im Supermarkt und eine Schätzung je Artikel.

Die Schätzung sucht Stichwörter im Namen. Ein Stichwort am Wortende gewinnt, weil bei deutschen
Zusammensetzungen das Grundwort hinten steht („Kräuterquark“ ist Quark, „Gemüsebrühe“ ist Brühe).
Danach gewinnt das längste Stichwort („Tomatenmark“ vor „Tomate“). Sie gilt nur, wenn die KI nichts weiß.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata

# Reihenfolge wie beim Gang durch einen typischen deutschen Supermarkt. Tiefkühl am Ende, damit es kalt bleibt.
CATEGORIES: list[tuple[str, str]] = [
    ("obst-gemuese", "Obst & Gemüse"),
    ("brot", "Brot & Backwaren"),
    ("kuehlregal", "Milch, Käse & Eier"),
    ("fleisch-fisch", "Fleisch, Wurst & Fisch"),
    ("vorrat", "Nudeln, Reis & Konserven"),
    ("backen-gewuerze", "Backen, Öl & Gewürze"),
    ("fruehstueck-suesses", "Frühstück, Kaffee & Süßes"),
    ("getraenke", "Getränke"),
    ("drogerie", "Drogerie & Baby"),
    ("haushalt", "Haushalt & Putzen"),
    ("tiefkuehl", "Tiefkühl"),
    ("sonstiges", "Sonstiges"),
]
KEYS = [key for key, _ in CATEGORIES]
ORDER = {key: i for i, key in enumerate(KEYS)}
FALLBACK = "sonstiges"
# Höher setzen, wenn sich die KI-Anleitung bessert: Dann fragt Einkauf alle gemerkten Artikel einmal neu.
KI_VERSION = 2

# Stichwörter ohne Umlaute (ae, oe, ue, ss) und klein, „+“ steht für ein Leerzeichen.
# Normal: irgendwo im Namen. „=wort“: nur als ganzes Wort.
# „*wort“: ein Wort endet so (Reis, Basmatireis, aber nicht Preiselbeeren).
KEYWORDS: dict[str, str] = {
    "obst-gemuese": """
        apfel aepfel birne banane orange mandarine clementine zitrone limette grapefruit kiwi mango ananas
        traube erdbeere himbeere heidelbeere blaubeere brombeere johannisbeere kirsche pflaume zwetschge
        pfirsich nektarine aprikose melone granatapfel avocado feige obst beeren tomate gurke paprika
        zucchini aubergine karotte moehre kartoffel zwiebel knoblauch lauch porree sellerie fenchel
        brokkoli broccoli blumenkohl rosenkohl kohlrabi kohl salat rucola spinat mangold radieschen
        rettich rote+bete pastinake kuerbis champignon pilz ingwer chili petersilie schnittlauch
        basilikum koriander dill minze rosmarin thymian kraeuter schalotte spargel maiskolben
        zuckerschoten gemuese sprossen
    """,
    "brot": """
        brot broetchen semmel toast baguette ciabatta croissant brezel laugen bagel wrap tortilla
        fladenbrot knaeckebrot zwieback kuchen torte berliner krapfen
    """,
    "kuehlregal": """
        milch joghurt jogurt quark skyr kefir buttermilch sahne schmand creme+fraiche cremefraiche
        butter margarine kaese gouda emmentaler parmesan mozzarella feta halloumi camembert brie
        mascarpone ricotta cheddar =ei =eier freilandeier pudding =hefe tofu hummus gnocchi tortellini
        blaetterteig pizzateig flammkuchenteig
    """,
    "fleisch-fisch": """
        fleisch hack haehnchen huhn huehnchen pute steak schnitzel kotelett gulasch braten rind schwein
        lamm kalb wurst wuerstchen salami schinken speck bacon mortadella aufschnitt chorizo cevapcici
        frikadelle fisch lachs forelle kabeljau seelachs garnelen shrimps scampi muscheln hering matjes
    """,
    "vorrat": """
        nudeln pasta spaghetti penne fusilli tagliatelle lasagneplatten lasagne+platten makkaroni *reis
        risotto couscous bulgur quinoa linsen kichererbsen bohnen =mais konserve dose tomatenmark passata
        passierte+tomaten gehackte+tomaten pizzatomaten kokosmilch bruehe suppe sauce sosse ketchup senf
        mayonnaise mayo remoulade pesto sojasauce sojasosse sriracha thunfisch essiggurken oliven kapern
        antipasti nuesse nuss mandeln cashew pinienkerne sonnenblumenkerne kartoffelpueree knoedel
        paniermehl semmelbroesel apfelmus
    """,
    "backen-gewuerze": """
        mehl zucker vanillezucker backpulver natron trockenhefe staerke kuvertuere =salz meersalz pfeffer
        paprikapulver curry kurkuma zimt muskat oregano kreuzkuemmel gewuerz chiliflocken =oel olivenoel
        rapsoel sonnenblumenoel sesamoel essig balsamico gelatine zitronensaft
    """,
    "fruehstueck-suesses": """
        muesli cornflakes haferflocken porridge granola marmelade konfituere honig nutella erdnussbutter
        aufstrich kaffee espresso kaffeebohnen =pads kapseln =tee kakao schokolade riegel kekse
        butterkekse plaetzchen gummibaerchen bonbons chips flips salzstangen cracker popcorn
        suessigkeiten
    """,
    "getraenke": """
        wasser sprudel =saft apfelsaft orangensaft schorle limo cola fanta sprite eistee =bier =wein
        rotwein weisswein sekt prosecco =gin vodka wodka =rum whisky likoer tonic energy smoothie
    """,
    "drogerie": """
        zahnpasta zahncreme zahnbuerste zahnseide mundspuelung shampoo spuelung duschgel seife deo creme
        bodylotion sonnencreme rasier tampons binden slipeinlagen wattestaebchen watte pflaster
        taschentuecher toilettenpapier klopapier feuchttuecher windeln babynahrung abschminktuecher
        haarspray haargel kondome tabletten vitamine nagellack
    """,
    "haushalt": """
        spuelmittel spuelmaschinentabs spuelmaschinensalz =tabs geschirrspueler klarspueler waschmittel
        weichspueler reiniger entkalker schwamm schwaemme lappen muellbeutel muelltueten alufolie
        frischhaltefolie backpapier gefrierbeutel kuechenrolle kuechenpapier servietten batterien
        gluehbirne kerzen teelichter streichhoelzer feuerzeug handschuhe katzenfutter hundefutter
        katzenstreu
    """,
    "tiefkuehl": """
        tiefkuehl tk- =tk tiefgekuehlt =eis eiscreme speiseeis pommes kroketten fischstaebchen rahmspinat
        eiswuerfel
    """,
}

# (Art, Stichwort, Kategorie), längstes Stichwort zuerst. Bei gleicher Länge zählt die Reihenfolge oben.
RULES: list[tuple[str, str, str]] = []
for _category, _words in KEYWORDS.items():
    for _raw in _words.split():
        _word = _raw.replace("+", " ")
        _kind = {"=": "word", "*": "end"}.get(_word[0], "part")
        RULES.append((_kind, _word.lstrip("=*"), _category))
RULES.sort(key=lambda r: -len(r[1]))


def _spelling(name: str) -> str:
    """Vergleichsform: Umlaute als ae/oe/ue wie in den Stichwörtern, Akzente weg, Satzzeichen als Leerzeichen."""
    text = unicodedata.normalize("NFC", name.casefold()).replace("ß", "ss")
    text = text.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue")
    text = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", re.sub(r"[^\w\- ]+", " ", text)).strip()


def _matches(kind: str, keyword: str, text: str) -> bool:
    if kind == "word":
        return re.search(rf"(^| ){re.escape(keyword)}( |$)", text) is not None
    if kind == "end":
        return any(w.endswith(keyword) for w in text.split(" "))
    return keyword in text


def _at_end(kind: str, keyword: str, text: str) -> bool:
    """Steht das Stichwort am Wortende, auch mit Plural-Endung („Kartoffeln“, „Tomaten“)?"""
    return kind != "part" or re.search(rf"{re.escape(keyword)}(n|en|e|s|er|ern)?( |$)", text) is not None


def guess(name: str) -> str:
    """Kategorie aus dem Namen raten: Grundwort am Ende vor längstem Stichwort. Unbekanntes kommt unter „Sonstiges“."""
    text = _spelling(name)
    hits = [(kind, keyword, category) for kind, keyword, category in RULES if _matches(kind, keyword, text)]
    # max() nimmt bei Gleichstand den ersten Treffer, RULES ist schon nach Länge sortiert
    best = max(hits, key=lambda h: (_at_end(*h[:2], text), len(h[1])), default=None)
    return best[2] if best else FALLBACK


def override_id(norm_name: str) -> str:
    """Feste ID für die eigene Kategorie eines Artikels, abgeleitet vom normalisierten Namen."""
    return hashlib.sha256(norm_name.encode()).hexdigest()[:32]
