import { ORDER_REPLACEMENT_ACTIVITY, TEST_TUBE_ACTIVITY } from "./workflow.mjs";

export const STATE_STORE_NAME = "statestore";

export function attemptStateKey(workflowInstanceId, tubeId) {
  if (!workflowInstanceId || !tubeId) {
    throw new TypeError("workflowInstanceId and tubeId are required for the state key");
  }
  return `vacuum-tube-attempt:${encodeURIComponent(workflowInstanceId)}:${encodeURIComponent(tubeId)}`;
}

export class SupplierClosedError extends Error {
  constructor() {
    super("supplier closed");
    this.name = "SupplierClosedError";
  }
}

/**
 * State adapter contract: get(key) returns the saved JSON value or nullish;
 * the Dapr HTTP client returns an empty string when a key is missing. save(key,
 * value) persists it. The Dapr state store, not process memory, owns the
 * attempt counter so it survives app restarts.
 */
function normalizeAttemptCount(value) {
  if (value === null || value === undefined || value === "") return 0;

  const count = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim() !== ""
      ? Number(value)
      : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new TypeError("Saved tube attempt count must be a non-negative integer");
  }
  return count;
}

export function createTestTubeActivity(state) {
  return async function testTube(activityContext, input) {
    const workflowInstanceId = activityContext.getWorkflowInstanceId();
    const key = attemptStateKey(workflowInstanceId, input.tubeId);
    const previousCount = await state.get(key);
    const attempts = normalizeAttemptCount(previousCount) + 1;
    await state.save(key, attempts);

    if (attempts <= input.failFirst) {
      throw new Error(`tube ${input.tubeId} flickered on attempt ${attempts}`);
    }
    return { tubeId: input.tubeId, attempts };
  };
}

export async function orderReplacement(_activityContext, input) {
  if (input.supplier.toLowerCase() === "closed") {
    throw new SupplierClosedError();
  }
  return {
    supplier: input.supplier,
    tubeIds: [...input.wornTubes],
    count: input.wornTubes.length,
  };
}

export function createDaprStateAdapter(daprClient) {
  return {
    async get(key) {
      return daprClient.state.get(STATE_STORE_NAME, key);
    },
    async save(key, value) {
      const result = await daprClient.state.save(STATE_STORE_NAME, [{ key, value }]);
      if (result?.error) {
        throw result.error;
      }
    },
  };
}

export const ACTIVITY_IMPLEMENTATIONS = Object.freeze({
  [TEST_TUBE_ACTIVITY]: createTestTubeActivity,
  [ORDER_REPLACEMENT_ACTIVITY]: orderReplacement,
});
