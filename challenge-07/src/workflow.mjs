export const WORKFLOW_NAME = "sleigh-bay-rollback";

export const RESERVE_STOCK_ACTIVITY = "reserve-stock";
export const RESERVE_WRAPPING_LINE_ACTIVITY = "reserve-wrapping-line";
export const RESERVE_SLEIGH_BAY_ACTIVITY = "reserve-sleigh-bay";
export const ASSIGN_PILOT_ACTIVITY = "assign-pilot";
export const RELEASE_STOCK_ACTIVITY = "release-stock";
export const RELEASE_WRAPPING_LINE_ACTIVITY = "release-wrapping-line";
export const RELEASE_SLEIGH_BAY_ACTIVITY = "release-sleigh-bay";

// maxNumberOfAttempts includes the initial call: the permanently unavailable
// pilot is attempted three times before the workflow starts compensation.
export const RESERVATION_RETRY_POLICY = Object.freeze({
  firstRetryInterval: 1,
  maxNumberOfAttempts: 3,
  backoffCoefficient: 2,
  maxRetryInterval: 2,
});

export const SAMPLE_INPUT = Object.freeze({
  bookingId: "BK-12",
  toy: "TRAIN",
  quantity: 40,
  wrappingLine: "WL-2",
  sleighBay: "BAY-4",
  pilot: "Rudolph",
  pilotAvailable: false,
});

function validateInput(input) {
  if (!input || typeof input !== "object") {
    throw new TypeError("Workflow input must be an object");
  }
  for (const field of ["bookingId", "toy", "wrappingLine", "sleighBay", "pilot"]) {
    if (typeof input[field] !== "string" || input[field].trim() === "") {
      throw new TypeError(`${field} must be a non-empty string`);
    }
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
    throw new TypeError("quantity must be a positive safe integer");
  }
  if (typeof input.pilotAvailable !== "boolean") {
    throw new TypeError("pilotAvailable must be a boolean");
  }
  return {
    bookingId: input.bookingId.trim(),
    toy: input.toy.trim(),
    quantity: input.quantity,
    wrappingLine: input.wrappingLine.trim(),
    sleighBay: input.sleighBay.trim(),
    pilot: input.pilot.trim(),
    pilotAvailable: input.pilotAvailable,
  };
}

function failureMessage(error) {
  return error?.failureDetails?.errorMessage ??
    error?.failureDetails?.getErrorMessage?.() ??
    error?.errorMessage ??
    (error instanceof Error ? error.message : String(error));
}

/**
 * Durable Saga: reserve each resource in order. The SDK's durable retry policy
 * handles transient activity errors; compensation starts only after an
 * activity's policy is exhausted. Keep I/O and side effects in activities.
 */
export function* sleighBayRollback(ctx, rawInput) {
  const booking = validateInput(rawInput);
  const completed = [];
  let activeStep = RESERVE_STOCK_ACTIVITY;

  try {
    const stock = yield ctx.callActivity(
      RESERVE_STOCK_ACTIVITY,
      {
        bookingId: booking.bookingId,
        toy: booking.toy,
        quantity: booking.quantity,
      },
      { retryPolicy: RESERVATION_RETRY_POLICY },
    );
    completed.push({
      step: RESERVE_STOCK_ACTIVITY,
      releaseActivity: RELEASE_STOCK_ACTIVITY,
      reservation: stock,
    });

    activeStep = RESERVE_WRAPPING_LINE_ACTIVITY;
    const wrappingLine = yield ctx.callActivity(
      RESERVE_WRAPPING_LINE_ACTIVITY,
      { bookingId: booking.bookingId, wrappingLine: booking.wrappingLine },
      { retryPolicy: RESERVATION_RETRY_POLICY },
    );
    completed.push({
      step: RESERVE_WRAPPING_LINE_ACTIVITY,
      releaseActivity: RELEASE_WRAPPING_LINE_ACTIVITY,
      reservation: wrappingLine,
    });

    activeStep = RESERVE_SLEIGH_BAY_ACTIVITY;
    const sleighBay = yield ctx.callActivity(
      RESERVE_SLEIGH_BAY_ACTIVITY,
      { bookingId: booking.bookingId, sleighBay: booking.sleighBay },
      { retryPolicy: RESERVATION_RETRY_POLICY },
    );
    completed.push({
      step: RESERVE_SLEIGH_BAY_ACTIVITY,
      releaseActivity: RELEASE_SLEIGH_BAY_ACTIVITY,
      reservation: sleighBay,
    });

    activeStep = ASSIGN_PILOT_ACTIVITY;
    const pilot = yield ctx.callActivity(
      ASSIGN_PILOT_ACTIVITY,
      {
        bookingId: booking.bookingId,
        pilot: booking.pilot,
        pilotAvailable: booking.pilotAvailable,
      },
      { retryPolicy: RESERVATION_RETRY_POLICY },
    );
    completed.push({ step: ASSIGN_PILOT_ACTIVITY, reservation: pilot });

    return {
      bookingId: booking.bookingId,
      status: "booked",
      failedStep: null,
      completedSteps: completed.map(({ step }) => step),
      compensations: [],
      compensationsRun: 0,
      reservations: completed.map(({ reservation }) => reservation),
    };
  } catch (error) {
    const compensations = [];
    for (const item of [...completed].reverse()) {
      const result = yield ctx.callActivity(item.releaseActivity, item.reservation);
      compensations.push(result.activity);
    }

    return {
      bookingId: booking.bookingId,
      status: "compensated",
      failedStep: activeStep,
      failureReason: failureMessage(error),
      completedSteps: completed.map(({ step }) => step),
      compensations,
      compensationsRun: compensations.length,
    };
  }
}
