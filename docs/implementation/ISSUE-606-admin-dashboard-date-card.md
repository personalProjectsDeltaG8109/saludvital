# Issue #606 — Improve the Admin Dashboard Date Card

## What changed

- Replaced the placeholder date symbol with a small, clear calendar icon.
- Grouped the real dashboard date, daily greeting, and supporting text into one compact card.
- Kept the date formatted in Spanish using the existing Bogota timezone.
- Kept the card out of the compact mobile banner so it does not compete with the greeting or overflow the screen.
- Added a browser check for the displayed date, layout at desktop widths, mobile overflow, and accessibility.

## Data and behavior

The card uses `dashboard.generatedAt`, which the dashboard service already provides. It does not use a sample date and does not add database or provider behavior.
