import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptStateKey,
  createDaprStateAdapter,
  createTestTubeActivity,
  SupplierClosedError,
} from "../src/activities.mjs";
import {
  ORDER_REPLACEMENT_ACTIVITY,
  SAMPLE_INPUT,
  TEST_TUBE_ACTIVITY,
  TEST_TUBE_RETRY_POLICY,
  vacuumTubeBankTest,
} from "../src/workflow.mjs";

function makeWorkflowContext() {
  const scheduled = [];
  return {
    scheduled,
    callActivity(...args) {
      const task = { activity: args[0], args };
      scheduled.push(task);
      return task;
    },
    whenAll(tasks) {
      return { kind: "whenAll", tasks };
    },
  };
}

function sampleTubeResults() {
  return [
    { tubeId: "T1", attempts: 3 },
    { tubeId: "T2", attempts: 1 },
    { tubeId: "T3", attempts: 2 },
    { tubeId: "T4", attempts: 1 },
    { tubeId: "T5", attempts: 3 },
    { tubeId: "T6", attempts: 1 },
  ];
}

test("workflow fans out all tubes, configures runtime retries, then catches replacement failure", () => {
  const ctx = makeWorkflowContext();
  const generator = vacuumTubeBankTest(ctx, SAMPLE_INPUT);

  const fanIn = generator.next();
  assert.equal(fanIn.done, false);
  assert.equal(fanIn.value.kind, "whenAll");
  assert.equal(ctx.scheduled.length, 6, "all tube activities are scheduled before fan-in");
  assert.deepEqual(
    ctx.scheduled.map(({ activity }) => activity),
    Array(6).fill(TEST_TUBE_ACTIVITY),
  );
  assert.deepEqual(ctx.scheduled[0].args[1], {
    bankId: "B-3",
    tubeId: "T1",
    failFirst: 2,
  });
  assert.deepEqual(ctx.scheduled[0].args[2].retryPolicy, {
    firstRetryInterval: 1,
    maxNumberOfAttempts: 4,
    backoffCoefficient: 2,
    maxRetryInterval: 5,
  });
  assert.equal(TEST_TUBE_RETRY_POLICY.maxNumberOfAttempts >= 3, true);

  const orderTask = generator.next(sampleTubeResults());
  assert.equal(orderTask.done, false);
  assert.equal(ctx.scheduled.length, 7);
  assert.equal(orderTask.value.activity, ORDER_REPLACEMENT_ACTIVITY);
  assert.equal(orderTask.value.args.length, 2, "order-replacement has no retry options");
  assert.deepEqual(orderTask.value.args[1], {
    bankId: "B-3",
    wornTubes: ["T1", "T3", "T5"],
    supplier: "closed",
  });

  const finished = generator.throw(new SupplierClosedError());
  assert.equal(finished.done, true);
  assert.deepEqual(finished.value, {
    bankId: "B-3",
    tubes: sampleTubeResults(),
    totalAttempts: 11,
    wornTubes: ["T1", "T3", "T5"],
    wornCount: 3,
    replacementOrder: { status: "failed", reason: "supplier closed" },
  });
});

test("workflow records the original nested Dapr activity failure message", () => {
  const ctx = makeWorkflowContext();
  const generator = vacuumTubeBankTest(ctx, {
    bankId: "B-3",
    tubes: [{ tubeId: "T1", failFirst: 0 }],
    supplier: "closed",
  });
  generator.next();
  generator.next([{ tubeId: "T1", attempts: 1 }]);

  const wrappedFailure = Object.assign(new Error("SDK wrapper text"), {
    failureDetails: { errorMessage: "supplier closed" },
  });
  const finished = generator.throw(wrappedFailure);
  assert.equal(finished.value.replacementOrder.reason, "supplier closed");
});

test("workflow returns a successful replacement result when the supplier is available", () => {
  const input = { bankId: "B-3", tubes: [{ tubeId: "T1", failFirst: 0 }], supplier: "open" };
  const ctx = makeWorkflowContext();
  const generator = vacuumTubeBankTest(ctx, input);
  generator.next();
  const orderTask = generator.next([{ tubeId: "T1", attempts: 1 }]);
  assert.equal(orderTask.value.activity, ORDER_REPLACEMENT_ACTIVITY);

  const finished = generator.next({ supplier: "open", tubeIds: [], count: 0 });
  assert.equal(finished.done, true);
  assert.deepEqual(finished.value.replacementOrder, {
    status: "ordered",
    supplier: "open",
    tubeIds: [],
    count: 0,
  });
  assert.equal(finished.value.totalAttempts, 1);
  assert.equal(finished.value.wornCount, 0);
});

test("test-tube persists the counter by workflow instance and tube and has no in-activity retry loop", async () => {
  const values = new Map();
  const writes = [];
  const state = {
    async get(key) {
      const value = values.get(key);
      return value === undefined ? "" : String(value);
    },
    async save(key, value) {
      values.set(key, value);
      writes.push([key, value]);
    },
  };
  const activity = createTestTubeActivity(state);
  const ctx = { getWorkflowInstanceId: () => "run-A" };
  const input = { bankId: "B-3", tubeId: "T1", failFirst: 2 };

  await assert.rejects(activity(ctx, input), /flickered on attempt 1/);
  await assert.rejects(activity(ctx, input), /flickered on attempt 2/);
  assert.deepEqual(await activity(ctx, input), { tubeId: "T1", attempts: 3 });

  const key = attemptStateKey("run-A", "T1");
  assert.equal(values.get(key), 3);
  assert.deepEqual(writes.map(([, value]) => value), [1, 2, 3]);

  const newRun = createTestTubeActivity(state);
  const secondRunContext = { getWorkflowInstanceId: () => "run-B" };
  assert.deepEqual(await newRun(secondRunContext, { ...input, failFirst: 0 }), {
    tubeId: "T1",
    attempts: 1,
  });
  assert.notEqual(attemptStateKey("run-A", "T1"), attemptStateKey("run-B", "T1"));
});

test("Dapr state adapter uses statestore-compatible get/save calls and surfaces returned errors", async () => {
  const calls = [];
  const adapter = createDaprStateAdapter({
    state: {
      async get(...args) {
        calls.push(["get", ...args]);
        return 2;
      },
      async save(...args) {
        calls.push(["save", ...args]);
        return { error: undefined };
      },
    },
  });

  assert.equal(await adapter.get("key"), 2);
  await adapter.save("key", 3);
  assert.deepEqual(calls, [
    ["get", "statestore", "key"],
    ["save", "statestore", [{ key: "key", value: 3 }]],
  ]);

  const failedAdapter = createDaprStateAdapter({
    state: { save: async () => ({ error: new Error("write failed") }) },
  });
  await assert.rejects(failedAdapter.save("key", 3), /write failed/);
});
