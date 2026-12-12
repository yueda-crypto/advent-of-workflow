export const WORKFLOW_NAME = "vacuum-tube-bank-test";
export const TEST_TUBE_ACTIVITY = "test-tube";
export const ORDER_REPLACEMENT_ACTIVITY = "order-replacement";

export const TEST_TUBE_RETRY_POLICY = Object.freeze({
  firstRetryInterval: 1,
  maxNumberOfAttempts: 4,
  backoffCoefficient: 2,
  maxRetryInterval: 5,
});

export const SAMPLE_INPUT = Object.freeze({
  bankId: " B-3 ",
  tubes: [
    { tubeId: " T1 ", failFirst: 2 },
    { tubeId: " T2 ", failFirst: 0 },
    { tubeId: " T3 ", failFirst: 1 },
    { tubeId: " T4 ", failFirst: 0 },
    { tubeId: " T5 ", failFirst: 2 },
    { tubeId: " T6 ", failFirst: 0 },
  ],
  supplier: " closed ",
});

function normalizeInput(input) {
  if (!input || typeof input !== "object") {
    throw new TypeError("Workflow input must be an object");
  }
  if (typeof input.bankId !== "string" || !input.bankId.trim()) {
    throw new TypeError("bankId must be a non-empty string");
  }
  if (!Array.isArray(input.tubes) || input.tubes.length === 0) {
    throw new TypeError("tubes must be a non-empty array");
  }
  if (typeof input.supplier !== "string" || !input.supplier.trim()) {
    throw new TypeError("supplier must be a non-empty string");
  }

  const tubes = input.tubes.map((tube, index) => {
    if (!tube || typeof tube.tubeId !== "string" || !tube.tubeId.trim()) {
      throw new TypeError(`tubes[${index}].tubeId must be a non-empty string`);
    }
    if (!Number.isInteger(tube.failFirst) || tube.failFirst < 0) {
      throw new TypeError(`tubes[${index}].failFirst must be a non-negative integer`);
    }
    return { tubeId: tube.tubeId.trim(), failFirst: tube.failFirst };
  });

  return {
    bankId: input.bankId.trim(),
    tubes,
    supplier: input.supplier.trim(),
  };
}

/**
 * Dapr JS workflows are deterministic generator functions. Keep side effects in
 * activities; schedule every tube first, then yield once for the fan-in.
 */
export function* vacuumTubeBankTest(ctx, input) {
  const bank = normalizeInput(input);

  const tubeTasks = bank.tubes.map(({ tubeId, failFirst }) =>
    ctx.callActivity(
      TEST_TUBE_ACTIVITY,
      { bankId: bank.bankId, tubeId, failFirst },
      { retryPolicy: TEST_TUBE_RETRY_POLICY },
    ),
  );
  const tubeResults = yield ctx.whenAll(tubeTasks);

  const wornTubes = tubeResults
    .filter((result) => result.attempts > 1)
    .map((result) => result.tubeId);
  const totalAttempts = tubeResults.reduce((sum, result) => sum + result.attempts, 0);

  let replacementOrder;
  try {
    // Intentionally no retryPolicy: this supplier failure is not transient.
    const order = yield ctx.callActivity(ORDER_REPLACEMENT_ACTIVITY, {
      bankId: bank.bankId,
      wornTubes,
      supplier: bank.supplier,
    });
    replacementOrder = { status: "ordered", ...order };
  } catch (error) {
    const reason = error?.failureDetails?.errorMessage ??
      error?.errorMessage ??
      (error instanceof Error ? error.message : String(error));
    replacementOrder = {
      status: "failed",
      reason,
    };
  }

  return {
    bankId: bank.bankId,
    tubes: tubeResults,
    totalAttempts,
    wornTubes,
    wornCount: wornTubes.length,
    replacementOrder,
  };
}
