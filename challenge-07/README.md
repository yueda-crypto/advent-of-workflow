# Challenge 07 — Sleigh Bay Rollback

A JavaScript Dapr Workflow implementation of Diagrid Advent of Workflow [Challenge 07: Sleigh Bay Rollback](https://github.com/diagrid-labs/advent-of-workflow/issues/14).

## What it demonstrates

- Four reservation activities chained strictly in order: `reserve-stock`, `reserve-wrapping-line`, `reserve-sleigh-bay`, `assign-pilot`.
- A Dapr SDK retry policy passed at each reservation's `ctx.callActivity` scheduling site. The policy allows three total attempts (initial call plus two retries), with 1- and 2-second retry intervals.
- The sample input makes `assign-pilot` fail on every attempt. The workflow catches the exhausted activity failure only after the first three reservations have completed.
- Separate release activities run for completed reservations in reverse order: `release-sleigh-bay`, `release-wrapping-line`, `release-stock`.
- The workflow returns `status: "compensated"` with the failed step, completed steps, compensation order, and `compensationsRun` instead of failing.
- All activities are plain local functions: no database, HTTP endpoint, or other service is called by the activities. A local SQLite actor-state component is provided only for Dapr Workflow's runtime state.

With the supplied input, `compensationsRun` is **3**.

## Local checks

```sh
npm install
npm test
npm run check
```

The Node test suite verifies the strict activity sequence, retry options on every reservation, exhausted-pilot failure handling, reverse-order releases, completed compensated output, and activity behavior. Unit tests do not replace a real Dapr runtime run.

## Run on Dapr OSS

Requirements: Node.js 18+, `@dapr/dapr` 3.19.0+, Dapr runtime 1.19+, and the local Dapr workflow scheduler/placement service. The Dapr Dev Dashboard is separate and can be started on port 9090 (or another free port).

```sh
# In a first terminal, start the local scheduler if it is not already running:
$HOME/.dapr/bin/scheduler --etcd-data-dir ./scheduler-data --placement-enabled

# In a second terminal, from this directory:
$HOME/.local/bin/dapr run \
  --app-id advent-workflow-sleigh-bay \
  --dapr-http-port 3501 \
  --dapr-grpc-port 50002 \
  --scheduler-host-address localhost:50006 \
  --placement-host-address= \
  --resources-path ./components \
  -- npm start
```

The app starts a single workflow instance using the challenge input and prints the completed output. For evidence, open the Dapr Dev Dashboard at `http://localhost:9090`, find the workflow instance, and capture Event History showing the pilot failure and the three releases. The challenge also requires the printed workflow output in the eventual submission.

### Validated local run

The sample was run successfully with Node.js 24.22.1, `@dapr/dapr` 3.19.0, Dapr CLI 1.19.1 and Dapr runtime 1.19.0. The workflow completed with `status: "compensated"` and `compensationsRun: 3`; its exact output is saved in `challenge-07-output.json`.

The Dapr Dev Dashboard's event history showed the three reservations complete, the pilot assignment fail three times with retry timers, then the three release activities complete in reverse order. The following images are separate views of that same local run, instance `sleigh-bay-12560c0b-5e45-4e82-a974-6d345918e195`:

- `challenge-07-event-history-reservations.png` — workflow start and successful reservations.
- `challenge-07-event-history-pilot-failure.png` — final pilot attempt, failure, and first release.
- `challenge-07-event-history-compensations.png` — all three releases and workflow completion.

## References

- [Official Challenge 07 issue](https://github.com/diagrid-labs/advent-of-workflow/issues/14)
- [Dapr JavaScript workflow authoring and retry policies](https://docs.dapr.io/developing-applications/sdks/js/js-workflow/js-workflow-authoring/)
- [Diagrid workflow compensation (Saga) pattern](https://docs.diagrid.io/develop/workflows/patterns/#compensation-saga)
- [Advent of Workflow project setup](https://github.com/diagrid-labs/advent-of-workflow/blob/main/README.md)

## Fresh validation (14 December 2026)

A fresh Dapr OSS run with CLI 1.19.1 and runtime 1.19.0 completed the workflow as `compensated`: `assign-pilot` failed after its retries, all three completed reservations were released in reverse order, and `compensationsRun` was 3. The local test suite now passes all nine tests, including a regression case for a sleigh-bay failure that must release only the earlier stock and wrapping-line reservations, in reverse order. JavaScript syntax checks also pass.
