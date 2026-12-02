import { describe, expect, jest, test } from "@jest/globals";
import {
    checkAdminWhatsAppTemplateStatus,
    getAdminWhatsAppTemplateConfiguration,
} from "../../src/modules/admin/services/adminWhatsAppTemplateService.js";

function createEnvironment(overrides = {}) {
    return {
        META_WHATSAPP_ACCESS_TOKEN: "server-only-token",
        META_WHATSAPP_BUSINESS_ACCOUNT_ID: "123456789012345",
        META_WHATSAPP_API_VERSION: "v25.0",
        META_WHATSAPP_TEMPLATE_LANGUAGE: "es_CO",
        META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME: "appointment_confirmation_es",
        META_WHATSAPP_REMINDER_TEMPLATE_NAME: "appointment_reminder_es",
        META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "appointment_reschedule_es",
        META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "appointment_cancellation_es",
        ...overrides,
    };
}

function createProviderResponse({ status = 200, body = { data: [] } } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    };
}

describe("administrator WhatsApp template configuration", () => {
    test("shows deployment configuration without revealing configured template names", () => {
        const templates = getAdminWhatsAppTemplateConfiguration(
            createEnvironment({
                META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
            }),
        );

        expect(templates).toHaveLength(4);
        expect(templates[0]).toMatchObject({
            name: "Confirmación de cita",
            configured: true,
            configurationStatus: "Configured",
            providerStatus: "Unknown",
            providerStatusLabel: "No consultada",
            language: "es_CO",
            providerChecked: false,
        });
        expect(templates[1]).toMatchObject({
            configured: false,
            language: null,
        });
        expect(JSON.stringify(templates)).not.toContain("appointment_confirmation_es");
        expect(JSON.stringify(templates)).not.toContain("server-only-token");
    });

    test("retrieves the real Meta approval status for configured template names", async () => {
        const environment = createEnvironment({
            META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
            META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "",
            META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "",
        });
        const fetchImplementation = jest.fn(async (url) => {
            expect(url.searchParams.get("name")).toBe("appointment_confirmation_es");
            expect(url.searchParams.get("language")).toBe("es_CO");
            expect(url.searchParams.get("fields")).toBe("name,status,language,category");
            return createProviderResponse({
                body: {
                    data: [
                        {
                            id: "meta-template-id",
                            name: "appointment_confirmation_es",
                            status: "APPROVED",
                            language: "es_CO",
                            category: "UTILITY",
                            components: [
                                { type: "BODY", text: "Sensitive provider template text" },
                            ],
                        },
                    ],
                },
            });
        });

        const result = await checkAdminWhatsAppTemplateStatus({
            environment,
            fetchImplementation,
        });

        expect(fetchImplementation).toHaveBeenCalledTimes(1);
        expect(fetchImplementation.mock.calls[0][1]).toMatchObject({
            method: "GET",
            headers: { Authorization: "Bearer server-only-token" },
        });
        expect(result.templates[0]).toMatchObject({
            configured: true,
            providerStatus: "APPROVED",
            providerStatusLabel: "Aprobada",
            providerCategory: "UTILITY",
            providerCategoryLabel: "Utilidad",
            language: "es_CO",
            providerChecked: true,
        });
        expect(result.templates[1]).toMatchObject({
            configured: false,
            providerStatusLabel: "No consultada",
        });
        const serializedResult = JSON.stringify(result);
        expect(serializedResult).not.toContain("server-only-token");
        expect(serializedResult).not.toContain("appointment_confirmation_es");
        expect(serializedResult).not.toContain("meta-template-id");
        expect(serializedResult).not.toContain("Sensitive provider template text");
    });

    test("maps a missing provider template without treating it as approved", async () => {
        const fetchImplementation = jest.fn(async () => createProviderResponse());

        const result = await checkAdminWhatsAppTemplateStatus({
            environment: createEnvironment({
                META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
                META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "",
                META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "",
            }),
            fetchImplementation,
        });

        expect(result.templates[0]).toMatchObject({
            providerStatus: "NotFound",
            providerStatusLabel: "No encontrada en Meta",
            providerChecked: true,
        });
    });

    test("does not call Meta when no application template is configured", async () => {
        const fetchImplementation = jest.fn();
        const environment = createEnvironment({
            META_WHATSAPP_ACCESS_TOKEN: "",
            META_WHATSAPP_BUSINESS_ACCOUNT_ID: "",
            META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME: "",
            META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
            META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "",
            META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "",
        });

        const result = await checkAdminWhatsAppTemplateStatus({
            environment,
            fetchImplementation,
        });

        expect(fetchImplementation).not.toHaveBeenCalled();
        expect(result.templates.every((template) => !template.configured)).toBe(true);
    });

    test("rejects incomplete or unsafe server configuration before contacting Meta", async () => {
        const fetchImplementation = jest.fn();

        await expect(
            checkAdminWhatsAppTemplateStatus({
                environment: createEnvironment({ META_WHATSAPP_BUSINESS_ACCOUNT_ID: "abc" }),
                fetchImplementation,
            }),
        ).rejects.toMatchObject({ statusCode: 503 });

        await expect(
            checkAdminWhatsAppTemplateStatus({
                environment: createEnvironment({ META_WHATSAPP_ACCESS_TOKEN: "" }),
                fetchImplementation,
            }),
        ).rejects.toMatchObject({ statusCode: 503 });

        expect(fetchImplementation).not.toHaveBeenCalled();
    });

    test("hides provider error details and tokens when Meta denies the request", async () => {
        const fetchImplementation = jest.fn(async () =>
            createProviderResponse({
                status: 401,
                body: {
                    error: {
                        message: "Invalid token server-only-token",
                        access_token: "server-only-token",
                    },
                },
            }),
        );

        await expect(
            checkAdminWhatsAppTemplateStatus({
                environment: createEnvironment({
                    META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
                    META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "",
                    META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "",
                }),
                fetchImplementation,
            }),
        ).rejects.toMatchObject({
            statusCode: 502,
            message: expect.not.stringContaining("server-only-token"),
        });
    });

    test("returns a safe message when the Meta request cannot reach the provider", async () => {
        const fetchImplementation = jest.fn().mockRejectedValue(new Error("network details"));

        await expect(
            checkAdminWhatsAppTemplateStatus({
                environment: createEnvironment({
                    META_WHATSAPP_REMINDER_TEMPLATE_NAME: "",
                    META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME: "",
                    META_WHATSAPP_CANCELLATION_TEMPLATE_NAME: "",
                }),
                fetchImplementation,
            }),
        ).rejects.toMatchObject({
            statusCode: 502,
            message: expect.not.stringContaining("network details"),
        });
    });
});
