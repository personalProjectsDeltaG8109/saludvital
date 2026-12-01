# Issue #600: Fix administrator notification history loading

## Problem

The administrator notification history could fail while preparing safe appointment date and time previews. The query builder treated JSON expressions as regular columns, which produced an invalid database expression in this query.

## Change

- Use fixed, reviewed SQL expressions for the stored appointment date and time fields.
- Keep search and list previews limited to those existing non-clinical fields.
- Add a focused test for the expressions used by the history query.

## Checks

- Jest: `tests/unit/adminNotificationDashboardService.test.js`
- ESLint and Prettier on the changed service and test

No database change or new package is needed.
