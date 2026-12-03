import os

import aws_cdk as cdk

from stacks.assistent_stack import AssistentStack

app = cdk.App()
AssistentStack(
    app,
    "QuartoAssistent",
    env=cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="eu-central-1"),
)
cdk.Tags.of(app).add("project", "quarto")
app.synth()
