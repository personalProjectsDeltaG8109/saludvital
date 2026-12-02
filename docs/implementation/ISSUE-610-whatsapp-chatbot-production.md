# Issue 610 — Prepare WhatsApp chatbot flows for production

## What changed

- Administrators can publish a saved draft from the WhatsApp flow page. The server checks the saved version again before publishing it.
- Publishing updates the active flow setting and archives the previous active version in one database transaction. If the update fails, the old flow remains active.
- A draft does not change the active flow. New conversations use the published version selected by the existing runtime setting.
- Automatic replies are disabled unless `WHATSAPP_CHATBOT_ENABLED=true` is set in the server environment. This rule applies in development and production. The administrator page shows whether the setting is enabled.
- Appointment templates remain read-only. The page reports local configuration and does not claim to know whether Meta approved a template.

## Checks

- Unit tests cover publishing a valid draft, rejecting a non-draft version, preserving the current version when runtime settings are unavailable, and the explicit chatbot setting.
- HTTP tests cover administrator-only access to the publishing action.
- Browser tests cover publishing a draft and the read-only template status.

## Limits

- Enabling the chatbot does not verify Meta credentials, webhook availability, template approval, or delivery. Those are separate provider checks.
- Set the environment variable only after reviewing the provider setup for that deployment. Do not put secrets in the browser or database.
