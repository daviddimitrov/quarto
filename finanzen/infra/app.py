import os

import aws_cdk as cdk

from stacks.haushalt_stack import HaushaltStack

app = cdk.App()
HaushaltStack(
    app,
    "Haushaltsgeld",
    env=cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="eu-central-1"),
)
cdk.Tags.of(app).add("project", "haushaltsgeld")
app.synth()
