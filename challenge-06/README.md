# Challenge 06 — Vacuum Tube Failure

This JavaScript implementation of Advent of Workflow Challenge 6 uses `@dapr/dapr` 3.19.0 and follows the challenge issue plus the official JavaScript workflow and state-management guides.

## What is implemented

- `vacuum-tube-bank-test` schedules all six `test-tube` activity tasks before yielding `ctx.whenAll(...)`.
- `test-tube` has a Dapr Workflow retry policy at the scheduling site: 4 total attempts, 1-second first retry interval, backoff coefficient 2, and 5-second maximum interval.
- Each tube-attempt counter is read and written through the Dapr state API in the `statestore` component, keyed by workflow instance ID and tube ID. The activity uses its activity context's workflow instance ID; the starter creates a fresh UUID-backed instance ID for each run.
- The activity normalizes the Dapr HTTP client's empty-string response for a missing key and numeric string values before incrementing the counter.
- `order-replacement` receives no retry policy. If the supplier is closed, it throws the dedicated `SupplierClosedError`; the workflow catches the activity failure and stores its reason in the report.
- The sample input is normalized (surrounding whitespace trimmed). Its report has `totalAttempts: 11`, worn tubes `T1`, `T3`, `T5` in input order, and `wornCount: 3`.

## Local checks

```sh
npm install
npm test
npm run check
```

The five unit tests use Node's built-in test runner and a fake state adapter. They verify workflow task scheduling/options, report calculations, activity counter behavior (including Dapr's missing-key response), run-scoped keys, and Dapr state adapter calls. The unit tests alone do not start Dapr or prove sidecar behavior.

## Real Dapr execution (validated)

The full workflow was run end-to-end with Node.js 24.22.1, Dapr CLI 1.19.1, Dapr runtime 1.19.0, the Scheduler service, and a SQLite `statestore` component (no Docker). The sidecar completed the workflow and returned the expected values: six tube results with attempts `[3, 1, 2, 1, 3, 1]`, `totalAttempts: 11`, `wornTubes: ["T1", "T3", "T5"]`, `wornCount: 3`, and a caught replacement-order failure with reason `supplier closed`.

To repeat the no-Docker run, install/initialize the Dapr CLI and runtime, then use two terminals from this directory. `components/statestore.yaml` configures SQLite as the `statestore` and actor state store.

```sh
# One-time runtime setup
$HOME/.local/bin/dapr init --slim --runtime-version 1.19.0

# Terminal 1: start the Scheduler with integrated actor placement
$HOME/.dapr/bin/scheduler --etcd-data-dir ./scheduler-data --placement-enabled

# Terminal 2: run the app with the local SQLite component
$HOME/.local/bin/dapr run \
  --app-id advent-workflow-vacuum-tube \
  --dapr-http-port 3500 \
  --dapr-grpc-port 50001 \
  --scheduler-host-address localhost:50006 \
  --placement-host-address= \
  --resources-path ./components \
  -- npm start
```

The app schedules a fresh workflow instance and prints its report on completion. `*.db` and `scheduler-data/` are ignored so local runtime files stay out of the repository. The package is marked `private` to prevent accidental publication to npm.

## References

- [Challenge 06 issue](https://github.com/diagrid-labs/advent-of-workflow/issues/13)
- [Dapr JS workflow authoring](https://docs.dapr.io/developing-applications/sdks/js/js-workflow/js-workflow-authoring/)
- [Dapr JS state management](https://docs.dapr.io/developing-applications/sdks/js/js-state-management/js-state-management-howto/)
- [Dapr no-Docker workflow quickstart](https://github.com/dapr/quickstarts/blob/master/workflows/javascript/sdk/README.md#run-without-docker)
