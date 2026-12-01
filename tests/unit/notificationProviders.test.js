import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { sendSms } from "../../src/modules/patient/services/smsService.js";
import {
    sendResendEmail,
    sendWhatsAppIdentityCode,
} from "../../src/modules/patient/services/resendEmailService.js";
import { verifyWhatsAppAccess } from "../../src/modules/patient/services/whatsappService.js";

const environmentKeys = [
    "INALAMBRIA_API_KEY",
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "RESEND_FROM_NAME",
    "RESEND_CONFIRMATION_SUBJECT",
    "RESEND_CONFIRMATION_HTML",
    "META_WHATSAPP_ACCESS_TOKEN",
    "META_WHATSAPP_PHONE_NUMBER_ID",
    "META_WHATSAPP_API_VERSION",
];
const originalEnvironment = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
);
const originalFetch = global.fetch;

afterEach(() => {
    environmentKeys.forEach((key) => {
        if (originalEnvironment[key] === undefined) delete process.env[key];
        else process.env[key] = originalEnvironment[key];
    });
    global.fetch = originalFetch;
});

describe("independent notification providers", () => {
    test("checks Meta phone-number access with a read-only request", async () => {
        process.env.META_WHATSAPP_ACCESS_TOKEN = "private-meta-token";
        process.env.META_WHATSAPP_PHONE_NUMBER_ID = "123456789";
        process.env.META_WHATSAPP_API_VERSION = "v25.0";
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                id: "123456789",
            }),
        });

        await expect(verifyWhatsAppAccess()).resolves.toEqual({ status: "verified" });

        const [url, options] = global.fetch.mock.calls[0];
        expect(String(url)).toBe("https://graph.facebook.com/v25.0/123456789?fields=id");
        expect(options.method).toBe("GET");
        expect(options.headers.Authorization).toBe("Bearer private-meta-token");
    });

    test("does not expose Meta error payloads from an access check", async () => {
        process.env.META_WHATSAPP_ACCESS_TOKEN = "private-meta-token";
        process.env.META_WHATSAPP_PHONE_NUMBER_ID = "123456789";
        process.env.META_WHATSAPP_API_VERSION = "v25.0";
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 403,
            json: async () => ({ error: { message: "private provider details" } }),
        });

        await expect(verifyWhatsAppAccess()).rejects.toMatchObject({
            statusCode: 502,
            message: expect.not.stringContaining("private provider details"),
        });
    });

    test("sends Colombian SMS through Inalambria Express", async () => {
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ jobId: "job-123" }),
        });
        await expect(sendSms({ to: "+573137498332", body: "Hola" })).resolves.toMatchObject({
            id: "job-123",
            status: "accepted",
        });
        expect(global.fetch.mock.calls[0][0]).toBe(
            "https://api.inalambria.express/v1/messages/send",
        );
        expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe(
            "Bearer test-inalambria-api-key",
        );
    });

    test("does not retry permanent Inalambria Express authorization failures", async () => {
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 403,
            json: async () => ({ MessageText: "private provider error" }),
        });

        await expect(sendSms({ to: "+573137498332", body: "Hola" })).rejects.toMatchObject({
            retryable: false,
            deliveryOutcome: "rejected",
        });
    });

    test("retries temporary Inalambria Express rate limits", async () => {
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 429,
            json: async () => ({}),
        });

        await expect(sendSms({ to: "+573137498332", body: "Hola" })).rejects.toMatchObject({
            retryable: true,
            deliveryOutcome: "rejected",
        });
    });

    test("classifies an Inalambria transport timeout as an uncertain SMS outcome", async () => {
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        global.fetch = jest.fn().mockRejectedValue(new Error("socket closed"));

        await expect(sendSms({ to: "+573137498332", body: "Hola" })).rejects.toMatchObject({
            retryable: false,
            deliveryOutcome: "unknown",
        });
    });

    test("sends transactional email through Resend", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest
            .fn()
            .mockResolvedValue({ ok: true, json: async () => ({ id: "email-1" }) });
        await expect(
            sendResendEmail({
                to: "patient@example.test",
                eventType: "appointment_reminder",
                body: "Cita <mañana>",
            }),
        ).resolves.toMatchObject({ id: "email-1", status: "accepted" });
        const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(global.fetch.mock.calls[0][0]).toBe("https://api.resend.com/emails");
        expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer test-resend-key");
        expect(requestBody.html).toContain("&lt;mañana&gt;");
    });

    test("sends Resend notifications with their stable idempotency key", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest
            .fn()
            .mockResolvedValue({ ok: true, json: async () => ({ id: "email-3" }) });

        await sendResendEmail({
            to: "patient@example.test",
            eventType: "appointment_reminder",
            body: "Recordatorio de cita.",
            idempotencyKey: "notification-418",
        });

        expect(global.fetch.mock.calls[0][1].headers["Idempotency-Key"]).toBe("notification-418");
    });

    test("classifies a Resend timeout as uncertain instead of retryable", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest.fn().mockRejectedValue(new Error("socket closed"));

        await expect(
            sendResendEmail({
                to: "patient@example.test",
                eventType: "appointment_reminder",
                body: "Recordatorio de cita.",
            }),
        ).rejects.toMatchObject({ retryable: false, deliveryOutcome: "unknown" });
    });

    test("treats an explicit Resend rate limit as a definite retryable rejection", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 429,
            json: async () => ({}),
        });

        await expect(
            sendResendEmail({
                to: "patient@example.test",
                eventType: "appointment_reminder",
                body: "Recordatorio de cita.",
            }),
        ).rejects.toMatchObject({ retryable: true, deliveryOutcome: "rejected" });
    });

    test("sends an appointment confirmation through the existing Resend adapter", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest
            .fn()
            .mockResolvedValue({ ok: true, json: async () => ({ id: "email-confirmation" }) });

        await expect(
            sendResendEmail({
                to: "patient@example.test",
                eventType: "appointment_confirmation",
                body: "Tu cita quedó confirmada para mañana.",
            }),
        ).resolves.toMatchObject({ id: "email-confirmation", status: "accepted" });

        const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(requestBody.subject).toBe("Confirmación de tu cita en SaludVital");
        expect(requestBody.html).toContain("Tu cita quedó confirmada para mañana.");
    });

    test("sends an identity code without exposing it in a response or error", async () => {
        process.env.RESEND_API_KEY = "test-resend-key";
        process.env.RESEND_FROM_EMAIL = "alerts@example.test";
        global.fetch = jest
            .fn()
            .mockResolvedValue({ ok: true, json: async () => ({ id: "email-2" }) });
        await expect(
            sendWhatsAppIdentityCode({ to: "patient@example.test", code: "348291" }),
        ).resolves.toEqual({ id: "email-2", status: "accepted" });
        expect(global.fetch.mock.calls[0][1].body).toContain("348291");
    });
});
