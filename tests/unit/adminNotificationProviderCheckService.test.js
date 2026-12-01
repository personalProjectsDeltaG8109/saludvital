import { afterEach, describe, expect, jest, test } from "@jest/globals";

const verifyWhatsAppAccess = jest.fn();
const sendResendTestEmail = jest.fn();
const sendSms = jest.fn();
const getInalambriaSmsJobStatus = jest.fn();
const verifyInalambriaExpressAccess = jest.fn();

jest.unstable_mockModule("../../src/modules/patient/services/whatsappService.js", () => ({
    verifyWhatsAppAccess,
}));
jest.unstable_mockModule("../../src/modules/patient/services/resendEmailService.js", () => ({
    sendResendTestEmail,
}));
jest.unstable_mockModule("../../src/modules/patient/services/smsService.js", () => ({
    sendSms,
    getInalambriaSmsJobStatus,
    verifyInalambriaExpressAccess,
}));

const { checkAdminNotificationProvider, getNotificationProviderCheckAvailability } =
    await import("../../src/modules/admin/services/adminNotificationProviderCheckService.js");

const environmentKeys = ["NODE_ENV", "NOTIFICATION_TEST_RECIPIENTS", "INALAMBRIA_API_KEY"];
const originalEnvironment = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
);

function restoreEnvironment() {
    for (const key of environmentKeys) {
        if (originalEnvironment[key] === undefined) delete process.env[key];
        else process.env[key] = originalEnvironment[key];
    }
}

afterEach(() => {
    restoreEnvironment();
    verifyWhatsAppAccess.mockReset();
    sendResendTestEmail.mockReset();
    sendSms.mockReset();
    getInalambriaSmsJobStatus.mockReset();
    verifyInalambriaExpressAccess.mockReset();
});

describe("administrator notification provider checks", () => {
    test("checks Meta access without sending a WhatsApp message", async () => {
        verifyWhatsAppAccess.mockResolvedValue({ status: "verified" });

        const result = await checkAdminNotificationProvider({ channel: "whatsapp" });

        expect(result).toMatchObject({ channel: "whatsapp", status: "verified" });
        expect(result.message).toContain("no envió mensajes");
        expect(verifyWhatsAppAccess).toHaveBeenCalledTimes(1);
        expect(sendResendTestEmail).not.toHaveBeenCalled();
        expect(sendSms).not.toHaveBeenCalled();
    });

    test("rejects unsupported channels before contacting a provider", async () => {
        await expect(checkAdminNotificationProvider({ channel: "internal" })).rejects.toMatchObject(
            { statusCode: 400 },
        );

        expect(verifyWhatsAppAccess).not.toHaveBeenCalled();
        expect(sendResendTestEmail).not.toHaveBeenCalled();
        expect(sendSms).not.toHaveBeenCalled();
    });

    test("validates email addresses before checking the test-recipient allowlist", async () => {
        await expect(
            checkAdminNotificationProvider({ channel: "email", recipient: "not-an-email" }),
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(sendResendTestEmail).not.toHaveBeenCalled();
    });

    test("does not send email to a destination outside the server allowlist", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "allowed@example.test";

        await expect(
            checkAdminNotificationProvider({ channel: "email", recipient: "other@example.test" }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(sendResendTestEmail).not.toHaveBeenCalled();
    });

    test("reports Resend acceptance without claiming inbox delivery", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "allowed@example.test";
        sendResendTestEmail.mockResolvedValue({ status: "accepted" });

        const result = await checkAdminNotificationProvider({
            channel: "email",
            recipient: "allowed@example.test",
        });

        expect(result).toMatchObject({ channel: "email", status: "accepted" });
        expect(result.message).toContain("no confirma");
        expect(sendResendTestEmail).toHaveBeenCalledWith(
            expect.objectContaining({ to: "allowed@example.test" }),
        );
    });

    test("verifies Express access without requiring a phone number or sending SMS", async () => {
        verifyInalambriaExpressAccess.mockResolvedValue({ status: "verified" });

        const result = await checkAdminNotificationProvider({ channel: "sms", action: "verify" });

        expect(result).toMatchObject({ channel: "sms", status: "verified" });
        expect(result.message).toContain("no envió un SMS");
        expect(verifyInalambriaExpressAccess).toHaveBeenCalledTimes(1);
        expect(sendSms).not.toHaveBeenCalled();
    });

    test("rejects a malformed Colombian phone number without sending SMS", async () => {
        await expect(
            checkAdminNotificationProvider({ channel: "sms", recipient: "3137498332" }),
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(sendSms).not.toHaveBeenCalled();
    });

    test("blocks test messages in production", async () => {
        process.env.NODE_ENV = "production";
        process.env.NOTIFICATION_TEST_RECIPIENTS = "+573137498332";

        await expect(
            checkAdminNotificationProvider({ channel: "sms", recipient: "+573137498332" }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(sendSms).not.toHaveBeenCalled();
    });

    test("keeps an accepted SMS pending when the job has no explicit delivery status", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "+573137498332";
        sendSms.mockResolvedValue({ id: "job-123", status: "accepted" });
        getInalambriaSmsJobStatus.mockResolvedValue({
            jobId: "job-123",
            jobStatus: "completed",
            messageStatus: "sent",
            deliveryStatus: null,
        });

        const result = await checkAdminNotificationProvider({
            channel: "sms",
            recipient: "+573137498332",
        });

        expect(result).toMatchObject({ channel: "sms", status: "accepted" });
        expect(result.message).toContain("no hay confirmación de entrega");
        expect(getInalambriaSmsJobStatus).toHaveBeenCalledWith("job-123");
    });

    test("shows SMS delivery only when Inalambria reports an explicit delivered status", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "+573137498332";
        sendSms.mockResolvedValue({ id: "job-123", status: "accepted" });
        getInalambriaSmsJobStatus.mockResolvedValue({ deliveryStatus: "delivered" });

        await expect(
            checkAdminNotificationProvider({ channel: "sms", recipient: "+573137498332" }),
        ).resolves.toMatchObject({ channel: "sms", status: "delivered" });
    });

    test("keeps a successful SMS send accepted if the status lookup fails", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "+573137498332";
        sendSms.mockResolvedValue({ id: "job-123", status: "accepted" });
        getInalambriaSmsJobStatus.mockRejectedValue(new Error("private provider details"));

        await expect(
            checkAdminNotificationProvider({ channel: "sms", recipient: "+573137498332" }),
        ).resolves.toMatchObject({ channel: "sms", status: "accepted" });
    });

    test("replaces unexpected provider errors instead of exposing details", async () => {
        process.env.NOTIFICATION_TEST_RECIPIENTS = "allowed@example.test";
        sendResendTestEmail.mockRejectedValue(new Error("private-api-token"));

        await expect(
            checkAdminNotificationProvider({ channel: "email", recipient: "allowed@example.test" }),
        ).rejects.toMatchObject({
            statusCode: 502,
            message: expect.not.stringContaining("private-api-token"),
        });
    });

    test("reports test and read-only access availability from safe configuration", () => {
        expect(
            getNotificationProviderCheckAvailability({
                NODE_ENV: "development",
                INALAMBRIA_API_KEY: "test-key",
                NOTIFICATION_TEST_RECIPIENTS: "",
            }),
        ).toEqual({
            testRecipientsConfigured: false,
            testSendingAllowed: true,
            smsAccessCheckAvailable: true,
        });

        expect(
            getNotificationProviderCheckAvailability({
                NODE_ENV: "production",
                INALAMBRIA_API_KEY: "your_inalambria_express_api_key",
                NOTIFICATION_TEST_RECIPIENTS: "",
            }),
        ).toEqual({
            testRecipientsConfigured: false,
            testSendingAllowed: false,
            smsAccessCheckAvailable: false,
        });
    });
});
