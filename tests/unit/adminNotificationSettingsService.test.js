import { afterEach, describe, expect, test } from "@jest/globals";
import {
    getAdminNotificationSettings,
    getNotificationProviderPreflight,
} from "../../src/modules/admin/services/adminNotificationSettingsService.js";

const environmentKeys = [
    "NOTIFICATION_DELIVERY_ENABLED",
    "META_WHATSAPP_ACCESS_TOKEN",
    "META_WHATSAPP_PHONE_NUMBER_ID",
    "META_WHATSAPP_BUSINESS_ACCOUNT_ID",
    "META_WHATSAPP_APP_SECRET",
    "META_WHATSAPP_WEBHOOK_VERIFY_TOKEN",
    "META_WHATSAPP_API_VERSION",
    "META_WHATSAPP_TEMPLATE_LANGUAGE",
    "META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME",
    "META_WHATSAPP_REMINDER_TEMPLATE_NAME",
    "META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME",
    "META_WHATSAPP_CANCELLATION_TEMPLATE_NAME",
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "RESEND_FROM_NAME",
    "INALAMBRIA_API_KEY",
    "NOTIFICATION_TEST_RECIPIENTS",
    "WHATSAPP_VERIFICATION_SECRET",
    "WHATSAPP_CHATBOT_ENABLED",
    "NODE_ENV",
];
const originalEnvironment = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
);

function clearProviderConfiguration() {
    for (const key of environmentKeys) delete process.env[key];
}

function setCompleteWhatsAppSendConfiguration() {
    process.env.META_WHATSAPP_ACCESS_TOKEN = "meta-private-token";
    process.env.META_WHATSAPP_PHONE_NUMBER_ID = "private-phone-id";
    process.env.META_WHATSAPP_API_VERSION = "v25.0";
    process.env.META_WHATSAPP_TEMPLATE_LANGUAGE = "es_CO";
    process.env.META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME = "confirmation";
    process.env.META_WHATSAPP_REMINDER_TEMPLATE_NAME = "reminder";
    process.env.META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME = "reschedule";
    process.env.META_WHATSAPP_CANCELLATION_TEMPLATE_NAME = "cancellation";
}

afterEach(() => {
    for (const key of environmentKeys) {
        if (originalEnvironment[key] === undefined) delete process.env[key];
        else process.env[key] = originalEnvironment[key];
    }
});

describe("administrator notification settings", () => {
    test("reports read-only provider configuration without exposing secret values", () => {
        clearProviderConfiguration();
        process.env.NOTIFICATION_DELIVERY_ENABLED = "true";
        setCompleteWhatsAppSendConfiguration();
        process.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID = "private-business-id";
        process.env.META_WHATSAPP_APP_SECRET = "private-app-secret";
        process.env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN = "private-webhook-token";
        process.env.META_WHATSAPP_API_VERSION = "v25.0";
        process.env.META_WHATSAPP_TEMPLATE_LANGUAGE = "es_CO";
        process.env.RESEND_API_KEY = "resend-private-key";
        process.env.RESEND_FROM_EMAIL = "notifications@saludvital.test";
        process.env.INALAMBRIA_API_KEY = "sms-private-api-key";
        process.env.NOTIFICATION_TEST_RECIPIENTS = "test@example.test";

        const settings = getAdminNotificationSettings();
        const serializedSettings = JSON.stringify(settings);

        expect(settings).toMatchObject({ deliveryEnabled: true, editable: false });
        expect(settings.channels.map(({ key }) => key)).toEqual(["whatsapp", "email", "sms"]);
        expect(settings.channels[0].configurationStatus).toBe("configured");
        expect(settings.channels[0].webhook.status).toBe("configured");
        expect(settings.channels[0].providerCheck).toMatchObject({
            mode: "read-only",
            available: true,
        });
        expect(settings.channels[1].providerCheck).toMatchObject({
            mode: "test-send",
            available: true,
            testRecipientsConfigured: true,
        });
        expect(settings.channels[2]).toMatchObject({
            provider: "Inalambria Express",
            providerCheck: {
                available: true,
                accessCheckAvailable: true,
                testRecipientsConfigured: true,
            },
        });
        expect(
            settings.channels.every(({ operationStatus }) => operationStatus === "unverified"),
        ).toBe(true);
        expect(serializedSettings).not.toContain("meta-private-token");
        expect(serializedSettings).not.toContain("private-phone-id");
        expect(serializedSettings).not.toContain("private-business-id");
        expect(serializedSettings).not.toContain("private-app-secret");
        expect(serializedSettings).not.toContain("private-webhook-token");
        expect(serializedSettings).not.toContain("resend-private-key");
        expect(serializedSettings).not.toContain("sms-private-api-key");
        expect(serializedSettings).not.toContain("INALAMBRIA_API_KEY");
        expect(serializedSettings).not.toContain("META_WHATSAPP_ACCESS_TOKEN");
    });

    test("distinguishes incomplete provider settings from an unverified connection", () => {
        clearProviderConfiguration();
        process.env.NOTIFICATION_DELIVERY_ENABLED = "true";

        const settings = getAdminNotificationSettings();

        expect(
            settings.channels.map(({ configurationStatus, operationStatus }) => [
                configurationStatus,
                operationStatus,
            ]),
        ).toEqual([
            ["incomplete", "unavailable"],
            ["incomplete", "unavailable"],
            ["incomplete", "unavailable"],
        ]);
    });

    test("offers an Express access check when only the API key is configured", () => {
        clearProviderConfiguration();
        process.env.INALAMBRIA_API_KEY = "valid-express-key";

        const sms = getAdminNotificationSettings().channels.find(({ key }) => key === "sms");

        expect(sms.provider).toBe("Inalambria Express");
        expect(sms.configurationStatus).toBe("configured");
        expect(sms.providerCheck.accessCheckAvailable).toBe(true);
        expect(sms.providerCheck.available).toBe(true);
    });

    test("requires the confirmation template for WhatsApp send readiness", () => {
        clearProviderConfiguration();
        setCompleteWhatsAppSendConfiguration();
        delete process.env.META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME;

        const preflight = getNotificationProviderPreflight();
        const whatsapp = preflight.channels.find(({ key }) => key === "whatsapp");

        expect(whatsapp.sendReady).toBe(false);
        expect(whatsapp.missingSendVariables).toContain("META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME");
    });

    test("reports webhook readiness separately from sending prerequisites", () => {
        clearProviderConfiguration();
        setCompleteWhatsAppSendConfiguration();
        process.env.META_WHATSAPP_APP_SECRET = "private-app-secret";

        const preflight = getNotificationProviderPreflight();
        const whatsapp = preflight.channels.find(({ key }) => key === "whatsapp");
        const settings = getAdminNotificationSettings();
        const whatsappSettings = settings.channels.find(({ key }) => key === "whatsapp");

        expect(whatsapp.sendReady).toBe(true);
        expect(whatsapp.webhookReady).toBe(false);
        expect(whatsapp.missingWebhookVariables).toContain("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
        expect(whatsappSettings.configurationStatus).toBe("configured");
        expect(whatsappSettings.webhook.status).toBe("incomplete");
    });

    test("preflight includes only missing variable names, never secret values", () => {
        clearProviderConfiguration();
        process.env.META_WHATSAPP_ACCESS_TOKEN = "do-not-print-this-token";

        const preflight = getNotificationProviderPreflight();
        const serializedPreflight = JSON.stringify(preflight);

        expect(preflight.channels[0].missingSendVariables).toContain(
            "META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME",
        );
        expect(serializedPreflight).not.toContain("do-not-print-this-token");
        expect(preflight.manualChecks.length).toBeGreaterThan(0);
    });

    test("keeps the chatbot disabled by default and checks the identity secret", () => {
        clearProviderConfiguration();
        process.env.NODE_ENV = "development";
        process.env.WHATSAPP_VERIFICATION_SECRET = "replace_with_a_long_random_secret";
        process.env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN = "your_private_verify_token";

        const preflight = getNotificationProviderPreflight();
        const whatsapp = preflight.channels.find(({ key }) => key === "whatsapp");

        expect(whatsapp.webhookReady).toBe(false);
        expect(whatsapp.missingWebhookVariables).toContain("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
        expect(preflight.chatbot.runtimeEnabled).toBe(false);
        expect(preflight.chatbot.identityVerificationReady).toBe(false);
        expect(preflight.chatbot.missingVariables).toEqual(["WHATSAPP_VERIFICATION_SECRET"]);
    });

    test("enables the chatbot in production only when explicitly configured", () => {
        clearProviderConfiguration();
        process.env.NODE_ENV = "production";
        process.env.WHATSAPP_CHATBOT_ENABLED = "true";

        expect(getNotificationProviderPreflight().chatbot.runtimeEnabled).toBe(true);

        process.env.WHATSAPP_CHATBOT_ENABLED = "false";
        expect(getNotificationProviderPreflight().chatbot.runtimeEnabled).toBe(false);
    });

    test("reports delivery disabled without changing patient-specific settings", () => {
        clearProviderConfiguration();

        const settings = getAdminNotificationSettings();

        expect(settings.deliveryEnabled).toBe(false);
        expect(
            settings.channels.every(({ operationStatus }) => operationStatus === "disabled"),
        ).toBe(true);
        expect(settings).not.toHaveProperty("patientPreferences");
        expect(settings).not.toHaveProperty("updates");
    });
});
