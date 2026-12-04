from datetime import date

from assistent import plan

TODAY = date(2026, 12, 3)

BODY = {
    "aufgaben": {
        "heute": [{"id": "t1", "name": "Küche saugen"}, {"id": "", "name": "ohne id"}, "kaputt"],
        "einmalig": [{"id": "t2", "name": "Steuer", "deadline": "2026-12-10", "geheim": {"x": 1}}],
        "evergreens": [{"id": "e1", "name": "Einkaufen"}],
    },
    "einkauf": {
        "liste": [{"id": "milch|l", "name": "Milch", "menge": 2, "einheit": "l", "erledigt": False}],
        "vorrat": [{"id": "s1", "name": "Klopapier", "offen": False}],
        "rezepte": [{"id": "r1", "name": "Lasagne"}],
        "katalog": ["Milch", "  Brot  ", 3],
    },
}


def ctx():
    return plan.context_from(BODY)


def test_kontext_nimmt_nur_bekannte_felder():
    c = ctx()
    assert c["aufgaben"]["heute"] == [{"id": "t1", "name": "Küche saugen"}]
    assert c["aufgaben"]["einmalig"] == [{"id": "t2", "name": "Steuer", "deadline": "2026-12-10"}]
    assert c["einkauf"]["liste"][0] == {"id": "milch|l", "name": "Milch", "menge": 2, "einheit": "l", "erledigt": False}
    assert c["einkauf"]["katalog"] == ["Milch", "Brot"]


def test_kontext_ohne_angaben_und_gekuerzt():
    c = plan.context_from({"aufgaben": "x", "einkauf": {"liste": [{"id": str(i), "name": "a"} for i in range(500)]}})
    assert c["aufgaben"]["heute"] == []
    assert len(c["einkauf"]["liste"]) == plan.MAX_ENTRIES


def test_nachricht_enthaelt_datum_und_satz():
    msg = plan.user_message("Milch", ctx(), TODAY)
    assert "Donnerstag, der 2026-12-03" in msg
    assert "<satz>\nMilch\n</satz>" in msg
    assert "aufgaben.heute: h1 Küche saugen\n" in msg
    assert "aufgaben.einmalig: e1 Steuer (bis 2026-12-10)\n" in msg
    assert "einkauf.liste: l1 Milch 2 l\n" in msg
    assert "einkauf.katalog: Milch\n" in msg
    assert plan.relevant(["Hafermilch", "Haferflocken", "Brot", "Milch"], "Ich brauche noch Hafermilch") == [
        "Hafermilch",
        "Haferflocken",
    ]
    assert "t1" not in msg


def test_kuerzel_werden_zu_ids():
    c = plan.context_from(
        {
            **BODY,
            "einkauf": {
                **BODY["einkauf"],
                "liste": [*BODY["einkauf"]["liste"], {"id": "brot", "name": "Brot", "erledigt": True}],
                "vorrat": [{"id": "s1", "name": "Klo;papier", "offen": True}],
            },
        }
    )
    assert plan.refs(c) == {"h1": "t1", "e1": "t2", "g1": "e1", "l1": "milch|l", "v1": "s1", "r1": "r1"}
    assert "v1 Klo,papier (offen)" in plan.render(c)
    assert plan.render(c).endswith("einkauf.katalog: -")
    assert "Brot" not in plan.render(c).split("katalog")[0]
    raw = [action(typ="aufgabe_erledigt", ref=" h1 "), action(typ="einkauf_abhaken", ref="milch|l"), "kaputt"]
    assert [a["ref"] if isinstance(a, dict) else a for a in plan.resolve(raw, c)] == ["t1", "", "kaputt"]
    assert plan.resolve("x", c) == []
    out = plan.check(plan.resolve(raw, c), c, TODAY)
    assert [a["text"] for a in out] == ["Erledigt: Küche saugen"]


def action(**kw):
    return {"ref": "", "name": "", "menge": "", "einheit": "", "deadline": "", "arbeit": False, **kw}


def test_neue_aufgabe_mit_deadline_und_arbeit():
    out = plan.check(
        [
            action(typ="aufgabe_neu", name="müll, rausbringen", deadline="2026-12-04"),
            action(typ="aufgabe_neu", name="Folien", arbeit=True, deadline="2020-01-01"),
            action(typ="aufgabe_neu", name="  "),
        ],
        ctx(),
        TODAY,
    )
    assert out == [
        {
            "typ": "aufgabe_neu",
            "name": "Müll rausbringen",
            "deadline": "2026-12-04",
            "arbeit": False,
            "text": "Einmalig: Müll rausbringen (bis 4.12.)",
        },
        {"typ": "aufgabe_neu", "name": "Folien", "deadline": None, "arbeit": True, "text": "Arbeit: Folien"},
    ]


def test_ungueltige_deadline_faellt_weg():
    out = plan.check([action(typ="aufgabe_neu", name="X", deadline="morgen")], ctx(), TODAY)
    assert out[0]["deadline"] is None


def test_aufgaben_nur_mit_bekannter_id_und_passender_liste():
    out = plan.check(
        [
            action(typ="aufgabe_erledigt", ref="t1"),
            action(typ="aufgabe_erledigt", ref="t1"),
            action(typ="aufgabe_morgen", ref="t2"),
            action(typ="aufgabe_naechste_woche", ref="t1"),
            action(typ="aufgabe_heute", ref="e1"),
            action(typ="aufgabe_heute", ref="t1"),
            action(typ="aufgabe_erledigt", ref="erfunden"),
            action(typ="loeschen", ref="t1"),
            "kaputt",
        ],
        ctx(),
        TODAY,
    )
    assert [(a["typ"], a["ref"], a["liste"], a["text"]) for a in out] == [
        ("aufgabe_erledigt", "t1", "heute", "Erledigt: Küche saugen"),
        ("aufgabe_morgen", "t2", "einmalig", "Auf morgen: Steuer"),
        ("aufgabe_naechste_woche", "t1", "heute", "Nächste Woche: Küche saugen"),
        ("aufgabe_heute", "e1", "evergreens", "Auf heute: Einkaufen"),
    ]


def test_einkauf():
    out = plan.check(
        [
            action(typ="einkauf_neu", name="Hafermilch", menge="2", einheit="l"),
            action(typ="einkauf_neu", name="Mehl", menge="0,5", einheit="kg"),
            action(typ="einkauf_neu", name="Brot", menge="", einheit="Stück"),
            action(typ="einkauf_neu", name="Eier", menge="6", einheit="Kartons"),
            action(typ="einkauf_neu", name="Käse", menge="-1", einheit="g"),
            action(typ="einkauf_neu", name=""),
            action(typ="einkauf_abhaken", ref="milch|l"),
            action(typ="vorrat_auf_liste", ref="s1"),
            action(typ="rezept_einplanen", ref="r1"),
            action(typ="rezept_einplanen", ref="t1"),
        ],
        ctx(),
        TODAY,
    )
    assert [a["text"] for a in out] == [
        "Auf die Liste: 2 l Hafermilch",
        "Auf die Liste: 0,5 kg Mehl",
        "Auf die Liste: Brot",
        "Auf die Liste: 6 Eier",
        "Auf die Liste: Käse",
        "Gekauft: Milch",
        "Auf die Liste: Klopapier",
        "Einplanen: Lasagne",
    ]
    assert out[0] | {} == {
        "typ": "einkauf_neu",
        "name": "Hafermilch",
        "menge": 2.0,
        "einheit": "l",
        "text": out[0]["text"],
    }
    assert out[2]["menge"] is None
    assert out[2]["einheit"] == ""
    assert out[3]["einheit"] == ""
    assert out[5] == {"typ": "einkauf_abhaken", "ref": "milch|l", "text": "Gekauft: Milch"}


def test_hoechstens_zwanzig_aktionen():
    many = [action(typ="einkauf_neu", name=f"A{i}") for i in range(30)]
    assert len(plan.check(many, ctx(), TODAY)) == plan.MAX_ACTIONS
    assert plan.check("kein array", ctx(), TODAY) == []
