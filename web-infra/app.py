import os

import aws_cdk as cdk

from stacks.web_stack import QuartoWebStack

app = cdk.App()
QuartoWebStack(
    app,
    "QuartoWeb",
    env=cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="eu-central-1"),
)
cdk.Tags.of(app).add("project", "quarto")
app.synth()
