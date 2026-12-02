# US-ADM-46 — View and Manage WhatsApp Message Templates

## Implementation

- Reused the existing administrator WhatsApp page, API, and administrator authorization middleware.
- Added a read-only view of the four Meta template names used by appointment confirmation, reminder, reschedule, and cancellation notifications. The confirmation template reuses `META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME` from the existing sender configuration.
- The view reports only whether the corresponding local template name is configured. It never returns provider identifiers or credentials.
- Added name and purpose search plus filtering by local configuration state. The list is bounded to the four application-supported appointment notification types.
- The interface distinguishes local template configuration from information returned by Meta. Template status and category are loaded only when an administrator requests a live check; the configured language is read from the server environment.
- The live check uses the deployed application's WABA ID, access token, API version, configured template names, and language. It performs read-only Meta Graph API requests and does not send WhatsApp messages.
- Provider status is matched by the configured template name and language. Missing templates and unrecognized statuses are shown as such instead of being treated as approved.
- The browser receives only the application template type, Spanish labels, category, language, status, and check time. It never receives the access token, provider template ID, configured provider name, template body, or raw provider errors.
- Added responsive summary cards and template cards with Spanish loading, empty, and filter results states. Search and filter controls are keyboard accessible.
- No creation or editing control is available because the application has no provider template registration or approval API. The catalog reports whether a local template name is configured without returning its value. Existing message delivery and sent history are unchanged.
- No database schema or dependency change was required.

## Limitations

- Meta template content retrieval, submission, and approval changes are not implemented. The administrator view is read-only.
- The application stores template names and sends configured runtime variables; it does not persist template text or a variable schema. These values cannot be edited or validated in the administrator interface.
- Existing runtime-variable behavior is covered for sending supplied values and rejecting malformed JSON. Placeholder-to-content validation cannot be performed because the provider template content and placeholder schema are unavailable.
- Local template-name presence does not prove that a provider template exists, is approved, or can be used for delivery. Only an on-demand response from Meta supplies its current status, and that status may change after the displayed check time.

## Follow-up — Issue #411

The original catalog omitted the existing appointment-confirmation template. Issue #411 adds it to the catalog and its local configuration counts while preserving the limitation that provider approval is not queried.

## Follow-up — Issue #612

Issue #612 adds the administrator's on-demand, read-only Meta check for the configured appointment templates. The access token must have the `whatsapp_business_management` permission in the production deployment. Local tests use mocked Meta responses; they do not verify production credentials.

## Verification

Verification:

- `npm.cmd test -- --runInBand tests/unit` — passed: 62 suites, 462 tests.
- `npm.cmd test -- --runInBand tests/integration/app.test.js` — passed: 1 suite, 60 tests, including administrator route authorization.
- `node tests/e2e/admin-whatsapp.e2e.js` — passed: template search, combined local configuration filtering, and no horizontal overflow at 320, 375, 768, and 1440 pixels.
- `npm.cmd run lint` — passed.
- `npm.cmd run format:check` — passed.
- `git diff --check` — passed.

### Issue #411 follow-up verification

- `npm.cmd test -- --runInBand tests/unit/adminWhatsAppTemplateService.test.js tests/unit/adminWhatsAppView.test.js` — passed: 2 suites, 7 tests.
- `npm.cmd test -- --runInBand` — passed: 131 suites, 1,053 tests.
- `node tests/e2e/admin-whatsapp.e2e.js` — passed: template catalog search, local configuration filters, summary counts, and responsive layout at the configured viewport widths.
- `npm.cmd run lint` — passed.
- Prettier check with `@prettier/plugin-pug` on all changed files — passed.
- `git diff --check` — passed.
