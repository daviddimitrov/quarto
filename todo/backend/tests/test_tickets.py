from conftest import call


def test_ticket_anlegen_schliessen_oeffnen(profile, db):
    status, t = call(
        "POST /user/{userId}/tickets", {"titel": "Push doppelt", "projekt": "Quarto", "labels": ["Bug", "Bug "]}
    )
    assert status == 201
    assert t["offen"] is True
    assert t["erledigt"] is None
    assert t["prio"] == "Mittel"
    assert t["labels"] == ["Bug"]
    path = {"ticketId": t["id"]}
    closed = call("PUT /user/{userId}/tickets/{ticketId}", {"offen": False}, path=path)[1]
    assert closed["erledigt"]
    assert closed["titel"] == "Push doppelt"
    # Erneut speichern behält das Datum, Wiederöffnen löscht es
    again = call("PUT /user/{userId}/tickets/{ticketId}", {"archiviert": True}, path=path)[1]
    assert again["erledigt"] == closed["erledigt"]
    assert again["archiviert"] is True
    assert call("PUT /user/{userId}/tickets/{ticketId}", {"offen": True}, path=path)[1]["erledigt"] is None
    assert [x["id"] for x in call("GET /user/{userId}/tickets")[1]["tickets"]] == [t["id"]]


def test_ticket_pruefung(profile, db):
    assert call("POST /user/{userId}/tickets", {"titel": " ", "projekt": "Quarto"})[0] == 400
    assert call("POST /user/{userId}/tickets", {"titel": "x", "projekt": "Quarto", "prio": "Egal"})[0] == 400
    assert call("PUT /user/{userId}/tickets/{ticketId}", {"titel": "x"}, path={"ticketId": "nix"})[0] == 404


def test_ticket_loeschen(profile, db):
    t = call("POST /user/{userId}/tickets", {"titel": "weg", "projekt": "Quarto"})[1]
    assert call("DELETE /user/{userId}/tickets/{ticketId}", path={"ticketId": t["id"]})[0] == 200
    assert call("GET /user/{userId}/tickets")[1]["tickets"] == []
