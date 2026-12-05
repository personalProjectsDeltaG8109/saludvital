# Issue #454: WhatsApp identity verification by email or SMS

## Delivered behavior

- The WhatsApp assistant offers **SMS (Recomendado)** first and **Correo electrónico** as selectable options after a patient enters a document number. The user can select an interactive option, reply with its number, or type the channel name, including “SMS (Recomendado)”.
- The assistant does not show a masked or complete destination. SMS is eligible only for the patient's Colombian profile phone after the patient verifies that number in **Perfil > Seguridad del celular**. Email is eligible only for the account's verified email address.
- A document that cannot be matched can be retried up to three times. Repeated channel delivery failures also return the conversation to the main menu after three attempts.
- Verification codes contain six digits, expire after five minutes, and allow at most five incorrect submissions. Requests have a 60-second cooldown and a limit of five per patient and per WhatsApp conversation in one hour.
- Codes are stored as HMAC-SHA-256 hashes using the existing `WHATSAPP_VERIFICATION_SECRET`. A WhatsApp challenge is bound to its patient, conversation, provider account, WhatsApp contact, channel, and destination hash. Selecting another channel invalidates the previous pending challenge.
- An ambiguous provider response does not trigger an automatic resend through another channel. Email requests use a provider idempotency key.
- A successful verification opens a fixed 15-minute session. Appointment booking, rescheduling, and cancellation check that session again immediately before writing. Blocked WhatsApp conversations stay blocked.

## Data and configuration

The migration adds `patients.phone_verified_at`, the `patient_phone_verifications` table, and WhatsApp challenge binding and delivery fields. Existing configuration is reused: `WHATSAPP_VERIFICATION_SECRET`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `INALAMBRIA_API_KEY`. No patient phone is treated as verified until its six-digit SMS code is confirmed from the authenticated profile.

## Verification

The implementation is covered by unit tests for both channel selections, account and contact binding, verified destinations, challenge expiration and attempts, cooldown and hourly limits, cross-conversation replay, ambiguous provider outcomes, fixed-session expiry, profile-phone verification, the migration, and chatbot retry behavior. The repository CI additionally runs MySQL integration tests, formatting, lint, CSS compilation, and Playwright flows.
