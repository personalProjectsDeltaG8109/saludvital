import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

const { getInalambriaSmsJobStatus, sendSms, verifyInalambriaExpressAccess } =
    await import("../../../src/modules/patient/services/smsService.js");

describe("Inalambria Express SMS service", () => {
    const environmentKeys = ["INALAMBRIA_API_KEY"];
    const originalEnvironment = Object.fromEntries(
        environmentKeys.map((key) => [key, process.env[key]]),
    );
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        globalThis.fetch = jest.fn();
    });

    afterEach(() => {
        for (const key of environmentKeys) {
            if (originalEnvironment[key] === undefined) delete process.env[key];
            else process.env[key] = originalEnvironment[key];
        }
        globalThis.fetch = originalFetch;
    });

    test("sends a Colombian SMS using the Express Bearer API and stores its job reference", async () => {
        globalThis.fetch.mockResolvedValue({
            ok: true,
            json: async () => ({ jobId: "job-123" }),
        });

        await expect(
            sendSms({
                to: "+573001234567",
                body: "Su cita está confirmada.",
                notificationId: 418,
            }),
        ).resolves.toEqual({ id: "job-123", status: "accepted" });

        expect(globalThis.fetch).toHaveBeenCalledWith(
            "https://api.inalambria.express/v1/messages/send",
            expect.objectContaining({
                method: "POST",
                headers: {
                    Authorization: "Bearer test-inalambria-api-key",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    content: "Su cita está confirmada.",
                    recipients: ["+573001234567"],
                    async: true,
                }),
            }),
        );
    });

    test("rejects invalid Colombian phone numbers before contacting the provider", async () => {
        await expect(sendSms({ to: "3001234567", body: "Mensaje" })).rejects.toThrow(
            "El destinatario debe ser un número celular válido de Colombia.",
        );

        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    test("rejects SMS content above the provider recommended limit", async () => {
        await expect(sendSms({ to: "+573001234567", body: "x".repeat(501) })).rejects.toMatchObject(
            { message: "El mensaje SMS debe tener entre 1 y 500 caracteres." },
        );

        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    test("reports a missing API key without making a provider request", async () => {
        delete process.env.INALAMBRIA_API_KEY;

        await expect(sendSms({ to: "+573001234567", body: "Mensaje" })).rejects.toThrow(
            "La integración de SMS no está configurada.",
        );

        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    test("does not expose provider response details when the API rejects a message", async () => {
        globalThis.fetch.mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({ detail: "private provider data" }),
        });

        const error = await sendSms({ to: "+573001234567", body: "Mensaje" }).catch(
            (rejection) => rejection,
        );

        expect(error.message).toBe("Inalambria Express rechazó el SMS (HTTP 401).");
        expect(error.message).not.toContain("private provider data");
        expect(error).toMatchObject({
            retryable: false,
            deliveryOutcome: "rejected",
        });
    });

    test("retries temporary Inalambria Express rate limits", async () => {
        globalThis.fetch.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });

        await expect(sendSms({ to: "+573001234567", body: "Mensaje" })).rejects.toMatchObject({
            retryable: true,
            deliveryOutcome: "rejected",
        });
    });

    test("marks network failures as uncertain without exposing the original error", async () => {
        globalThis.fetch.mockRejectedValue(new Error("private network diagnostic"));

        const error = await sendSms({ to: "+573001234567", body: "Mensaje" }).catch(
            (rejection) => rejection,
        );

        expect(error.message).toBe("Inalambria Express no confirmó el resultado de la solicitud.");
        expect(error.message).not.toContain("private network diagnostic");
        expect(error).toMatchObject({ retryable: false, deliveryOutcome: "unknown" });
    });

    test("does not treat a completed provider job or sent message as handset delivery", async () => {
        globalThis.fetch.mockResolvedValue({
            ok: true,
            json: async () => ({
                id: "job-123",
                status: "COMPLETED",
                result: { consumptions: [{ status: "sent" }] },
            }),
        });

        await expect(getInalambriaSmsJobStatus("job-123")).resolves.toEqual({
            jobId: "job-123",
            jobStatus: "completed",
            messageStatus: "sent",
            deliveryStatus: null,
        });
        expect(globalThis.fetch.mock.calls[0][0]).toBe(
            "https://api.inalambria.express/v1/messages/job/job-123",
        );
    });

    test.each(["delivered", "failed"])(
        "uses an explicit provider message status of %s",
        async (status) => {
            globalThis.fetch.mockResolvedValue({
                ok: true,
                json: async () => ({
                    status: "COMPLETED",
                    result: { consumptions: [{ status }] },
                }),
            });

            await expect(getInalambriaSmsJobStatus("job-123")).resolves.toMatchObject({
                deliveryStatus: status,
                messageStatus: status,
            });
        },
    );

    test("does not treat a failed processing job as a confirmed handset delivery failure", async () => {
        globalThis.fetch.mockResolvedValue({
            ok: true,
            json: async () => ({ id: "job-123", status: "FAILED" }),
        });

        await expect(getInalambriaSmsJobStatus("job-123")).resolves.toMatchObject({
            jobStatus: "failed",
            deliveryStatus: null,
        });
    });

    test("rejects unsafe job references before contacting the provider", async () => {
        await expect(getInalambriaSmsJobStatus("job/123?token=secret")).rejects.toThrow(
            "La referencia del SMS no es válida.",
        );
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    test("verifies Express account access with a read-only balance request", async () => {
        globalThis.fetch.mockResolvedValue({ ok: true, json: async () => ({ balance: 123 }) });

        await expect(verifyInalambriaExpressAccess()).resolves.toEqual({ status: "verified" });
        expect(globalThis.fetch).toHaveBeenCalledWith(
            "https://api.inalambria.express/v1/messages/balance",
            expect.objectContaining({
                method: "GET",
                headers: {
                    Authorization: "Bearer test-inalambria-api-key",
                    "Content-Type": "application/json",
                },
            }),
        );
    });
});
