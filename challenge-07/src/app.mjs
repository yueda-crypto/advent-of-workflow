import {
  DaprWorkflowClient,
  WorkflowRuntime,
  WorkflowRuntimeStatus,
} from "@dapr/dapr";
import { randomUUID } from "node:crypto";
import { ACTIVITY_IMPLEMENTATIONS } from "./activities.mjs";
import { SAMPLE_INPUT, sleighBayRollback, WORKFLOW_NAME } from "./workflow.mjs";

const daprHost = process.env.DAPR_HOST ?? "127.0.0.1";
const daprGrpcPort = process.env.DAPR_GRPC_PORT ?? "50001";
const daprOptions = { daprHost, daprPort: daprGrpcPort };
const runtime = new WorkflowRuntime(daprOptions);
const client = new DaprWorkflowClient(daprOptions);

runtime.registerWorkflowByName(WORKFLOW_NAME, sleighBayRollback);
for (const [name, implementation] of Object.entries(ACTIVITY_IMPLEMENTATIONS)) {
  runtime.registerActivityWithName(name, implementation);
}

try {
  await runtime.start();
  const instanceId = `sleigh-bay-${randomUUID()}`;
  await client.scheduleNewWorkflow(WORKFLOW_NAME, SAMPLE_INPUT, instanceId);
  console.log(`Scheduled ${WORKFLOW_NAME} with instance ID ${instanceId}`);

  const state = await client.waitForWorkflowCompletion(instanceId, true, 120);
  if (!state || state.runtimeStatus !== WorkflowRuntimeStatus.COMPLETED) {
    const reason = state?.workflowFailureDetails?.getErrorMessage?.() ??
      `Workflow did not complete: ${state?.runtimeStatus ?? "no state"}`;
    throw new Error(reason);
  }

  const output = state.getOutput();
  console.log(JSON.stringify(output, null, 2));
  if (output?.status !== "compensated") {
    throw new Error(`Expected compensated result, received ${output?.status ?? "no status"}`);
  }
} finally {
  await runtime.stop();
  await client.stop();
}
