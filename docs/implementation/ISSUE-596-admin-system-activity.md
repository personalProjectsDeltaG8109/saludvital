# Issue 596 — Keep audit activity separate from sent messages

## What changed

- The dashboard's “Últimos 5” link now opens the existing audit history.
- The dashboard's “Últimos 4” link opens the notification delivery history.
- Each recent message opens its own saved delivery details.
- Audit activity is not shown as a WhatsApp, email, or SMS channel.
- The notification page no longer shows a disabled “Sistema” delivery tab.
- Message labels describe provider acceptance or a failed send. They do not claim delivery without provider confirmation.

## Checks

- `npm.cmd test -- --runInBand tests/unit/adminDashboardNotifications.test.js` — passed: 1 suite, 5 tests.
- `npm.cmd test -- --runInBand tests/unit/adminDashboardActivityLinks.test.js tests/unit/adminDashboardNotifications.test.js` — passed: 2 suites, 6 tests.
- `npm.cmd test -- --runInBand --testPathIgnorePatterns=mysql.test.js` — passed: 149 suites, 1,243 tests.
- `node tests/e2e/admin-notifications.e2e.js` — passed: detail links, filters, pagination, accessibility, and responsive widths from 320 to 1,440 pixels.
- `npm.cmd run lint` — passed.
- `npm.cmd run format:check` — passed.
- `npm.cmd run css:build` — passed; the generated CSS file was kept out of the change.
- The full Jest run and full Playwright run could not complete because this clean worktree has no MySQL login configured. The full Jest run had 16 MySQL suites fail to connect; the full browser run stopped at its initial server startup for the same reason. No `.env` file was read.

## Scope

This change reuses the existing audit and notification records. It does not add a database table, provider integration, or message-sending operation.
