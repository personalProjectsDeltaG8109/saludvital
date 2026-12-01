# Issue #604: Make notification details clearer

## Problem

Some notification descriptions used the same delivery wording for every channel. The channel icons were also shown as text symbols, and the send history in the detail window was difficult to read.

## Change

- Show explanations that match the selected channel: WhatsApp, email, SMS, or all channels.
- Use the existing vector icon set and the WhatsApp brand image for channel icons.
- Center each channel icon and label in the history table.
- Keep one link to notification settings on the dashboard.
- Center the detail window and give its close icon and event timeline clear spacing.
- Keep the activity log, provider checks, notification records, and delivery rules unchanged.

## Checks

- Passed: focused Jest checks for `adminNotificationDashboardService` and the application routes (2 suites, 115 tests).
- Passed: `npm run lint`.
- Passed: `npm run format:check`.
- Passed: `npm run css:build`.
- Passed: `node tests/e2e/admin-notifications.e2e.js`, including its accessibility and responsive layout checks.
- Not completed successfully: the full Jest suite. MySQL integration suites could not connect because this isolated worktree has no local database credentials. The suite reported `Access denied for user ''@'localhost'`; no credentials were read or copied.
- The full `npm run test:e2e` command was not run; the notification-specific browser test above was run instead.

No database change or new package is needed.
