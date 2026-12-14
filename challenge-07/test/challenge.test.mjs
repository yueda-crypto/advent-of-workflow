import assert from "node:assert/strict";
import test from "node:test";
import {
  assignPilot,
  releaseSleighBay,
  releaseStock,
  releaseWrappingLine,
  reserveSleighBay,
  reserveStock,
  reserveWrappingLine,
} from "../src/activities.mjs";
import {
  ASSIGN_PILOT_ACTIVITY,
  RELEASE_SLEIGH_BAY_ACTIVITY,
  RELEASE_STOCK_ACTIVITY,
  RELEASE_WRAPPING_LINE_ACTIVITY,
  RESERVE_SLEIGH_BAY_ACTIVITY,
  RESERVE_STOCK_ACTIVITY,
  RESERVE_WRAPPING_LINE_ACTIVITY,
  RESERVATION_RETRY_POLICY,
  SAMPLE_INPUT,
  sleighBayRollback,
} from "../src/workflow.mjs";

function makeWorkflowContext() {
  const scheduled = [];
  return {
    scheduled,
    callActivity(name, input, options) {
      const task = { name, input, options };
      scheduled.push(task);
      return task;
    },
  };
}

function reservationResults() {
  return {
    [RESERVE_STOCK_ACTIVITY]: {
      bookingId: "BK-12", resource: "stock", toy: "TRAIN", quantity: 40, status: "reserved",
    },
    [RESERVE_WRAPPING_LINE_ACTIVITY]: {
      bookingId: "BK-12", resource: "wrapping-line", wrappingLine: "WL-2", status: "reserved",
    },
    [RESERVE_SLEIGH_BAY_ACTIVITY]: {
      bookingId: "BK-12", resource: "sleigh-bay", sleighBay: "BAY-4", status: "reserved",
    },
    [ASSIGN_PILOT_ACTIVITY]: {
      bookingId: "BK-12", resource: "pilot", pilot: "Rudolph", status: "assigned",
    },
  };
}

function compensationResult(activity) {
  return { activity, status: "released" };
}

test("workflow schedules all four reservations strictly in order with SDK retry policies", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  const results = reservationResults();
  const reservationNames = [
    RESERVE_STOCK_ACTIVITY,
    RESERVE_WRAPPING_LINE_ACTIVITY,
    RESERVE_SLEIGH_BAY_ACTIVITY,
    ASSIGN_PILOT_ACTIVITY,
  ];

  for (const name of reservationNames) {
    const next = generator.next(
      ctx.scheduled.length === 0 ? undefined : results[ctx.scheduled.at(-1).name],
    );
    assert.equal(next.done, false);
    assert.equal(next.value.name, name);
    assert.deepEqual(next.value.options.retryPolicy, RESERVATION_RETRY_POLICY);
  }

  const finished = generator.next(results[ASSIGN_PILOT_ACTIVITY]);
  assert.equal(finished.done, true);
  assert.equal(finished.value.status, "booked");
  assert.deepEqual(finished.value.completedSteps, reservationNames);
  assert.deepEqual(
    ctx.scheduled.map(({ name }) => name),
    reservationNames,
  );
  assert.equal(ctx.scheduled.every(({ options }) => options?.retryPolicy), true);
  assert.equal(RESERVATION_RETRY_POLICY.maxNumberOfAttempts, 3);
});

test("exhausted pilot retries compensate completed reservations in reverse order and complete compensated", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  const results = reservationResults();
  const expectedReservations = [
    RESERVE_STOCK_ACTIVITY,
    RESERVE_WRAPPING_LINE_ACTIVITY,
    RESERVE_SLEIGH_BAY_ACTIVITY,
  ];

  for (const name of expectedReservations) {
    const previous = ctx.scheduled.at(-1);
    const next = generator.next(previous ? results[previous.name] : undefined);
    assert.equal(next.done, false);
    assert.equal(next.value.name, name);
    assert.deepEqual(next.value.options.retryPolicy, RESERVATION_RETRY_POLICY);
  }

  const pilotTask = generator.next(results[RESERVE_SLEIGH_BAY_ACTIVITY]);
  assert.equal(pilotTask.done, false);
  assert.equal(pilotTask.value.name, ASSIGN_PILOT_ACTIVITY);
  assert.deepEqual(pilotTask.value.options.retryPolicy, RESERVATION_RETRY_POLICY);

  const releaseNames = [
    RELEASE_SLEIGH_BAY_ACTIVITY,
    RELEASE_WRAPPING_LINE_ACTIVITY,
    RELEASE_STOCK_ACTIVITY,
  ];
  let next = generator.throw(new Error("Pilot Rudolph is unavailable after retries"));
  for (const name of releaseNames) {
    assert.equal(next.done, false);
    assert.equal(next.value.name, name);
    assert.equal(next.value.options, undefined, "compensation is a separate activity without reservation retry options");
    next = generator.next(compensationResult(name));
  }

  assert.equal(next.done, true);
  assert.deepEqual(next.value, {
    bookingId: "BK-12",
    status: "compensated",
    failedStep: ASSIGN_PILOT_ACTIVITY,
    failureReason: "Pilot Rudolph is unavailable after retries",
    completedSteps: expectedReservations,
    compensations: releaseNames,
    compensationsRun: 3,
  });
  assert.equal(ctx.scheduled.some(({ name }) => name === "release-pilot"), false);
  assert.deepEqual(
    ctx.scheduled.map(({ name }) => name),
    [...expectedReservations, ASSIGN_PILOT_ACTIVITY, ...releaseNames],
  );
});

test("the four reservation activities succeed locally and the pilot throws while unavailable", () => {
  assert.equal(reserveStock(null, { bookingId: "BK-12", toy: "TRAIN", quantity: 40 }).status, "reserved");
  assert.equal(reserveWrappingLine(null, { bookingId: "BK-12", wrappingLine: "WL-2" }).status, "reserved");
  assert.equal(reserveSleighBay(null, { bookingId: "BK-12", sleighBay: "BAY-4" }).status, "reserved");
  assert.throws(
    () => assignPilot(null, { bookingId: "BK-12", pilot: "Rudolph", pilotAvailable: false }),
    /Pilot Rudolph is unavailable/,
  );
  assert.equal(
    assignPilot(null, { bookingId: "BK-12", pilot: "Rudolph", pilotAvailable: true }).status,
    "assigned",
  );
});

test("release activities return the correct independent compensation names", () => {
  const reservation = { bookingId: "BK-12" };
  assert.equal(releaseSleighBay(null, reservation).activity, RELEASE_SLEIGH_BAY_ACTIVITY);
  assert.equal(releaseWrappingLine(null, reservation).activity, RELEASE_WRAPPING_LINE_ACTIVITY);
  assert.equal(releaseStock(null, reservation).activity, RELEASE_STOCK_ACTIVITY);
});

test("invalid workflow inputs are rejected before scheduling activities", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, { ...SAMPLE_INPUT, quantity: 0 });
  assert.throws(
    () => generator.next(),
    /quantity must be a positive safe integer/,
  );
  assert.equal(ctx.scheduled.length, 0);
});

test("an exhausted first reservation failure has no compensation", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  assert.equal(generator.next().value.name, RESERVE_STOCK_ACTIVITY);
  const finished = generator.throw(new Error("stock unavailable"));
  assert.equal(finished.done, true);
  assert.equal(finished.value.status, "compensated");
  assert.equal(finished.value.failedStep, RESERVE_STOCK_ACTIVITY);
  assert.deepEqual(finished.value.completedSteps, []);
  assert.deepEqual(finished.value.compensations, []);
  assert.equal(finished.value.compensationsRun, 0);
  assert.equal(ctx.scheduled.length, 1);
});

test("a wrapping-line failure releases stock only", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  const results = reservationResults();
  assert.equal(generator.next().value.name, RESERVE_STOCK_ACTIVITY);
  assert.equal(generator.next(results[RESERVE_STOCK_ACTIVITY]).value.name, RESERVE_WRAPPING_LINE_ACTIVITY);
  const releaseTask = generator.throw(new Error("wrapping line unavailable"));
  assert.equal(releaseTask.value.name, RELEASE_STOCK_ACTIVITY);
  const finished = generator.next(compensationResult(RELEASE_STOCK_ACTIVITY));
  assert.equal(finished.done, true);
  assert.equal(finished.value.failedStep, RESERVE_WRAPPING_LINE_ACTIVITY);
  assert.deepEqual(finished.value.completedSteps, [RESERVE_STOCK_ACTIVITY]);
  assert.deepEqual(finished.value.compensations, [RELEASE_STOCK_ACTIVITY]);
  assert.equal(finished.value.compensationsRun, 1);
});

test("a sleigh-bay failure releases the two completed reservations in reverse order", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  const results = reservationResults();

  assert.equal(generator.next().value.name, RESERVE_STOCK_ACTIVITY);
  assert.equal(generator.next(results[RESERVE_STOCK_ACTIVITY]).value.name, RESERVE_WRAPPING_LINE_ACTIVITY);
  assert.equal(generator.next(results[RESERVE_WRAPPING_LINE_ACTIVITY]).value.name, RESERVE_SLEIGH_BAY_ACTIVITY);

  let next = generator.throw(new Error("sleigh bay unavailable"));
  assert.equal(next.value.name, RELEASE_WRAPPING_LINE_ACTIVITY);
  next = generator.next(compensationResult(RELEASE_WRAPPING_LINE_ACTIVITY));
  assert.equal(next.value.name, RELEASE_STOCK_ACTIVITY);
  const finished = generator.next(compensationResult(RELEASE_STOCK_ACTIVITY));

  assert.equal(finished.done, true);
  assert.equal(finished.value.status, "compensated");
  assert.equal(finished.value.failedStep, RESERVE_SLEIGH_BAY_ACTIVITY);
  assert.deepEqual(finished.value.completedSteps, [RESERVE_STOCK_ACTIVITY, RESERVE_WRAPPING_LINE_ACTIVITY]);
  assert.deepEqual(finished.value.compensations, [RELEASE_WRAPPING_LINE_ACTIVITY, RELEASE_STOCK_ACTIVITY]);
  assert.equal(finished.value.compensationsRun, 2);
});

test("a failed compensation does not falsely report a completed rollback", () => {
  const ctx = makeWorkflowContext();
  const generator = sleighBayRollback(ctx, SAMPLE_INPUT);
  const results = reservationResults();
  generator.next();
  generator.next(results[RESERVE_STOCK_ACTIVITY]);
  const releaseTask = generator.throw(new Error("wrapping unavailable"));
  assert.equal(releaseTask.value.name, RELEASE_STOCK_ACTIVITY);
  assert.throws(() => generator.throw(new Error("release failed")), /release failed/);
});
