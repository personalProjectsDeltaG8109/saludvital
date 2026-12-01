# Issue 597 — Check notification provider access

**GitHub issue:** [#597 — Verify notification provider connections](https://github.com/personalProjectsDeltaG8109/saludvital/issues/597)

## What changed

- Added a protected administrator action to check Meta WhatsApp Cloud API access with a read-only request. It does not send a WhatsApp message or verify webhook reachability.
- Added explicit test-email and test-SMS actions for Resend and Inalambria Express. They only send outside production and only to a destination listed in `NOTIFICATION_TEST_RECIPIENTS` on the server.
- Added a read-only Inalambria Express access check using the account balance endpoint. It needs `INALAMBRIA_API_KEY` and does not send an SMS.
- The SMS sender uses the Express Bearer API and records its returned job reference. It checks the job status once after a manual test send.
- Test messages use fixed, non-clinical content. They are not saved as patient notifications and do not change patient preferences.
- The page distinguishes account access, provider acceptance, and confirmed delivery. A completed Express job or a `sent` result is not presented as proof that an SMS reached a phone; only an explicit provider delivery status is treated as delivered.
- Provider errors are replaced with short Spanish guidance. API keys, tokens, full provider responses, and test destinations are not returned by settings responses.
- Test results appear only for the current page view. They are not stored as historical verification records.

## Current integration limit

The active SMS adapter uses `INALAMBRIA_API_KEY` with Inalambria Express. The access check confirms that the API key can access the account; it does not confirm phone delivery. Express job lookup is attempted once after a manual test send, but a later delivery update is not continuously tracked or stored as event history.

## Verification

The automated checks mock provider responses. They do not send real email or SMS and do not contact Meta or Inalambria. A real account check requires `INALAMBRIA_API_KEY`; a real SMS test also requires a development environment and an allowed destination in `NOTIFICATION_TEST_RECIPIENTS`.
