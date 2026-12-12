import {
  CommunicationProtocolEnum,
  DaprClient,
  DaprWorkflowClient,
  JsonSerializer,
  WorkflowRuntime,
  WorkflowRuntimeStatus,
} from "@dapr/dapr";
import { randomUUID } from "node:crypto";
import {
  createDaprStateAdapter,
  createTestTubeActivity,
  orderReplacement,
} from "./activities.mjs";
import {
  ORDER_REPLACEMENT_ACTIVITY,
  SAMPLE_INPUT,
  TEST_TUBE_ACTIVITY,
  WORKFLOW_NAME,
  vacuumTubeBankTest,
} from "./workflow.mjs";

const daprHost = process.env.DAPR_HOST ?? "127.0.0.1";
const daprHttpPort = process.env.DAPR_HTTP_PORT ?? "3500";
const daprGrpcPort = process.env.DAPR_GRPC_PORT ?? "50001";

const daprClient = new DaprClient({
  daprHost,
  daprPort: daprHttpPort,
  communicationProtocol: CommunicationProtocolEnum.HTTP,
  serializer: new JsonSerializer(),
});
const workflowOptions = { daprHost, daprPort: daprGrpcPort };
const runtime = new WorkflowRuntime(workflowOptions);
const workflowClient = new DaprWorkflowClient(workflowOptions);

runtime
  .registerWorkflowByName(WORKFLOW_NAME, vacuumTubeBankTest)
  .registerActivityWithName(
    TEST_TUBE_ACTIVITY,
    createTestTubeActivity(createDaprStateAdapter(daprClient)),
  )
  .registerActivityWithName(ORDER_REPLACEMENT_ACTIVITY, orderReplacement);

try {
  await runtime.start();

  // A fresh instance ID is essential: attempt state is scoped to this run.
  const instanceId = `vacuum-bank-${randomUUID()}`;
  await workflowClient.scheduleNewWorkflow(WORKFLOW_NAME, SAMPLE_INPUT, instanceId);
  console.log(`Scheduled ${WORKFLOW_NAME} with instance ID ${instanceId}`);

  const state = await workflowClient.waitForWorkflowCompletion(instanceId, true, 300);
  if (!state || state.runtimeStatus !== WorkflowRuntimeStatus.COMPLETED) {
    const details = state?.workflowFailureDetails?.getErrorMessage();
    throw new Error(details ?? `Workflow did not complete: ${state?.runtimeStatus ?? "no state"}`);
  }

  console.log(JSON.stringify(state.getOutput(), null, 2));
} finally {
  await runtime.stop();
  await workflowClient.stop();
  await daprClient.stop();
}
