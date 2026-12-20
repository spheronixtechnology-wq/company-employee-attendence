# Ops Portal screens (shared source)

These files are the single source for the Ops Portal screens. They are copied into
`apps/employee/src/ops`, `apps/manager/src/ops` and `apps/admin/src/ops` by:

    npm run sync:ops-ui      (from the repo root)

Edit here, run the sync, then build. Each file imports `../lib/api`, which is the app's own
axios client, so the same screen works in every portal with that portal's login.
