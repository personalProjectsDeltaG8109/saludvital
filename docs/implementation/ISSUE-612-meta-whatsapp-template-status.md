# Issue #612 — Check WhatsApp Template Status with Meta

## What changed

- Added a button for administrators to request the current status of the appointment templates directly from Meta.
- The check uses the settings from the running deployment, so the deployed application uses its production settings. It does not send a message or change a template.
- The page shows the provider status, language, category, and the time of the last check when Meta returns them.
- Missing templates, missing settings, provider errors, and unknown statuses are shown without claiming approval.
- The access token, provider template IDs, template names, template contents, and raw provider errors are not sent to the browser.
- Added tests for the returned statuses, missing settings, provider errors, protected access, and sensitive information.

## Requirements for the production deployment

- Set the WABA ID, Meta access token, Graph API version, template language, and the four template names in the production environment.
- The access token needs the `whatsapp_business_management` permission to read WhatsApp templates.
- Deploy the change, open **WhatsApp y chatbot → Plantillas de mensajes**, and select **Consultar estado en Meta**.

## Limits

- The check reports the status returned by Meta at the time of the request. It does not guarantee that a future message will be delivered.
- Template content is not retrieved. This change cannot create, edit, submit, or approve templates.
- Automated tests mock Meta's response. A real production check still depends on the deployment's credentials and permissions.
