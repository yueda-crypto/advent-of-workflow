import {
  ASSIGN_PILOT_ACTIVITY,
  RELEASE_SLEIGH_BAY_ACTIVITY,
  RELEASE_STOCK_ACTIVITY,
  RELEASE_WRAPPING_LINE_ACTIVITY,
  RESERVE_SLEIGH_BAY_ACTIVITY,
  RESERVE_STOCK_ACTIVITY,
  RESERVE_WRAPPING_LINE_ACTIVITY,
} from "./workflow.mjs";

function requireBookingId(input) {
  if (!input || typeof input.bookingId !== "string" || input.bookingId.trim() === "") {
    throw new TypeError("bookingId is required");
  }
}

export function reserveStock(_activityContext, input) {
  requireBookingId(input);
  if (typeof input.toy !== "string" || !Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
    throw new TypeError("toy and a positive quantity are required");
  }
  return {
    bookingId: input.bookingId,
    resource: "stock",
    toy: input.toy,
    quantity: input.quantity,
    status: "reserved",
  };
}

export function reserveWrappingLine(_activityContext, input) {
  requireBookingId(input);
  if (typeof input.wrappingLine !== "string" || input.wrappingLine.trim() === "") {
    throw new TypeError("wrappingLine is required");
  }
  return {
    bookingId: input.bookingId,
    resource: "wrapping-line",
    wrappingLine: input.wrappingLine,
    status: "reserved",
  };
}

export function reserveSleighBay(_activityContext, input) {
  requireBookingId(input);
  if (typeof input.sleighBay !== "string" || input.sleighBay.trim() === "") {
    throw new TypeError("sleighBay is required");
  }
  return {
    bookingId: input.bookingId,
    resource: "sleigh-bay",
    sleighBay: input.sleighBay,
    status: "reserved",
  };
}

export function assignPilot(_activityContext, input) {
  requireBookingId(input);
  if (typeof input.pilot !== "string" || input.pilot.trim() === "") {
    throw new TypeError("pilot is required");
  }
  if (typeof input.pilotAvailable !== "boolean") {
    throw new TypeError("pilotAvailable must be a boolean");
  }
  if (!input.pilotAvailable) {
    // Ordinary retriable failure: the workflow SDK retries this activity before
    // the exhausted failure is thrown into the workflow and caught for Saga rollback.
    throw new Error(`Pilot ${input.pilot} is unavailable`);
  }
  return {
    bookingId: input.bookingId,
    resource: "pilot",
    pilot: input.pilot,
    status: "assigned",
  };
}

function release(input, resource, activity) {
  requireBookingId(input);
  return {
    bookingId: input.bookingId,
    resource,
    activity,
    status: "released",
  };
}

export function releaseStock(_activityContext, input) {
  return release(input, "stock", RELEASE_STOCK_ACTIVITY);
}

export function releaseWrappingLine(_activityContext, input) {
  return release(input, "wrapping-line", RELEASE_WRAPPING_LINE_ACTIVITY);
}

export function releaseSleighBay(_activityContext, input) {
  return release(input, "sleigh-bay", RELEASE_SLEIGH_BAY_ACTIVITY);
}

export const ACTIVITY_IMPLEMENTATIONS = Object.freeze({
  [RESERVE_STOCK_ACTIVITY]: reserveStock,
  [RESERVE_WRAPPING_LINE_ACTIVITY]: reserveWrappingLine,
  [RESERVE_SLEIGH_BAY_ACTIVITY]: reserveSleighBay,
  [ASSIGN_PILOT_ACTIVITY]: assignPilot,
  [RELEASE_STOCK_ACTIVITY]: releaseStock,
  [RELEASE_WRAPPING_LINE_ACTIVITY]: releaseWrappingLine,
  [RELEASE_SLEIGH_BAY_ACTIVITY]: releaseSleighBay,
});
