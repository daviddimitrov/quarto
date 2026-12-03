import io
import json

import boto3
import pytest
from moto import mock_aws

from einkauf import api, ki
from einkauf.repo import Repo


@pytest.fixture
def repo(monkeypatch):
    monkeypatch.setenv("AWS_DEFAULT_REGION", "eu-central-1")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    with mock_aws():
        table = boto3.resource("dynamodb").create_table(
            TableName="t",
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        yield Repo(table)


class FakeLambda:
    """Steht für den KI-Assistenten. `answer` ist die Zuordnung, die er liefert, `calls` die gefragten Namen."""

    def __init__(self, answer=None, error=False):
        self.answer = answer or {}
        self.error = error
        self.calls = []

    def invoke(self, FunctionName, Payload):
        body = json.loads(Payload)
        self.calls.append(body["artikel"])
        if self.error:
            raise RuntimeError("weg")
        found = {n: self.answer[n] for n in body["artikel"] if n in self.answer}
        return {"Payload": io.BytesIO(json.dumps({"kategorien": found}).encode())}


@pytest.fixture(autouse=True)
def assistant(monkeypatch):
    """Ohne KI-Antwort, wie wenn der Assistent noch nicht deployt ist. Tests setzen `answer` bei Bedarf."""
    fake = FakeLambda()
    monkeypatch.setattr(api, "_classifier", ki.Classifier(fake))
    return fake
