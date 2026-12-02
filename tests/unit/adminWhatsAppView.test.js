import { describe, expect, test } from "@jest/globals";
import pug from "pug";

function createOverviewData(overrides = {}) {
    return {
        selectedTab: "summary",
        activityPeriodDays: 7,
        summary: {
            conversationsToday: 0,
            requestsToday: 0,
            pendingRequestsToday: 0,
            sentToday: 0,
            failedToday: 0,
            activeConversations: 0,
            configurationStatus: "Incomplete",
        },
        integrationConfiguration: {
            provider: "Meta WhatsApp Cloud API",
            status: "Incomplete",
            senderConfigured: false,
            credentialsConfigured: false,
            templates: [
                { name: "Recordatorio de cita", configured: false },
                { name: "Reprogramación de cita", configured: false },
                { name: "Cancelación de cita", configured: false },
            ],
        },
        chatbotStatus: "Disabled",
        chatbotEnabled: false,
        chatbotStatusMessage: "Las respuestas automáticas están deshabilitadas.",
        conversationsByDay: [{ date: "2026-10-28", label: "Mié 28", count: 0 }],
        appointmentRequestStatuses: [
            { status: "Pending", label: "Pendientes", count: 0 },
            { status: "Confirmed", label: "Confirmadas", count: 0 },
            { status: "Rejected", label: "Rechazadas", count: 0 },
            { status: "Cancelled", label: "Canceladas", count: 0 },
            { status: "Expired", label: "Vencidas", count: 0 },
        ],
        requestStatusTotal: 0,
        requestStatusStyle: "conic-gradient(#e8eef7 0deg 360deg)",
        recentRequests: [],
        recentSystemEvents: [],
        recentMessagePreviews: [],
        chatbotFlows: [],
        notificationAlertCount: 0,
        rows: [],
        pagination: { page: 1, pageSize: 8, totalItems: 0, totalPages: 1 },
        ...overrides,
    };
}

describe("administrator WhatsApp overview view", () => {
    test("renders the six sections and honest empty or unavailable states", () => {
        const html = pug.renderFile("views/admin/whatsapp.pug", {
            pageTitle: "WhatsApp y chatbot | SaludVital",
            adminName: "Administradora",
            adminHeaderName: "Laura Méndez",
            adminHeaderRole: "Administrador",
            adminPhotoUrl: "/uploads/profile-photos/admin.png",
            whatsapp: createOverviewData({ notificationAlertCount: 3 }),
        });

        expect(html).toContain("WhatsApp y chatbot");
        expect(html).toContain('src="/uploads/profile-photos/admin.png"');
        expect(html).toContain("Laura Méndez");
        expect(html).toContain("Administrador");
        expect(html).not.toContain("admin-user-chevron");
        expect(html).toContain("data-admin-topbar");
        expect(html).toContain('href="/admin/dashboard#admin-notifications-title"');
        expect(html).toContain(">3</b>");
        expect(html).toMatch(
            /<a class="admin-nav-link is-active" href="\/admin\/whatsapp"[^>]*aria-current="page"/,
        );
        expect(html).toContain("Conversaciones");
        expect(html).toContain("Solicitudes de citas");
        expect(html).toContain("Ver todos");
        expect(html).toMatch(/data-whatsapp-open-deliveries/);
        expect(html).toContain("Flujos del chatbot");
        expect(html).toContain("Plantillas de mensajes");
        expect(html).toContain("Configuración e integración");
        expect(html).toContain("No hay conversaciones iniciadas durante este período.");
        expect(html).toContain("No hay solicitudes registradas durante este período.");
        expect(html).toContain("Respuestas automáticas desactivadas");
        expect(html).toContain("No verificado");
        expect(html).toContain("Configuración local incompleta");
        expect(html).not.toMatch(/Conectado|Activo|%|\+\d{10,}/);
    });

    test("escapes displayed names and excludes message content and provider secrets", () => {
        const html = pug.renderFile("views/admin/partials/admin-whatsapp-summary.pug", {
            whatsapp: createOverviewData({
                recentRequests: [
                    {
                        id: 1,
                        patientName: "<script>alert(1)</script>",
                        specialty: "Pediatría",
                        status: "Pending",
                        statusLabel: "Pendientes",
                        createdAt: new Date("2026-10-28T15:00:00Z"),
                    },
                ],
                recentMessagePreviews: [
                    {
                        patientName: "Laura Méndez",
                        initials: "L",
                        directionLabel: "Mensaje recibido",
                        messageTypeLabel: "Texto",
                        processingStatusLabel: "Procesado",
                        occurredAt: new Date("2026-10-28T15:00:00Z"),
                    },
                ],
            }),
        });

        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(html).not.toContain("<script>alert(1)</script>");
        expect(html).toContain("Laura Méndez");
        expect(html).not.toMatch(/clinical notes|message body|auth token|account sid/i);
    });

    test("renders the delivery monitor with persisted statuses and safe failed-message details", () => {
        const html = pug.renderFile("views/admin/whatsapp.pug", {
            pageTitle: "WhatsApp y chatbot | SaludVital",
            adminName: "Administradora",
            whatsapp: createOverviewData({
                selectedTab: "deliveries",
                deliveryStatuses: [
                    { status: "Pending", label: "Pendiente", count: 1 },
                    { status: "Failed", label: "Fallido", count: 1 },
                ],
                deliveryTotal: 2,
                deliveryFilters: { status: "Failed", dateFrom: "", dateTo: "" },
                rows: [
                    {
                        recipientName: "Laura Mendez",
                        contactNumber: "••••567",
                        eventLabel: "Recordatorio de cita",
                        status: "Failed",
                        statusLabel: "Fallido",
                        occurredAt: new Date("2026-10-28T15:00:00Z"),
                        error: { description: "El proveedor no está disponible.", code: "503" },
                    },
                ],
            }),
        });

        expect(html).toContain("Mensajes y estado de envío");
        expect(html).toContain("Fecha desde");
        expect(html).toContain("Fecha hasta");
        expect(html).toContain("Laura Mendez");
        expect(html).toContain("••••567");
        expect(html).toContain("El proveedor no está disponible.");
        expect(html).toContain("Aceptado por proveedor");
        expect(html).not.toContain("+573001234567");
        expect(html).toMatch(/aria-labelledby="admin-whatsapp-tab-summary"/);
        expect(html).not.toMatch(/data-whatsapp-tab="deliveries"/);
        expect(html.match(/role="tab"/g)).toHaveLength(6);
    });

    test("renders real local template configuration without claiming provider approval", () => {
        const html = pug.renderFile("views/admin/whatsapp.pug", {
            pageTitle: "WhatsApp y chatbot | SaludVital",
            adminName: "Administradora",
            whatsapp: createOverviewData({
                selectedTab: "templates",
                integrationConfiguration: {
                    provider: "Meta WhatsApp Cloud API",
                    status: "Configured",
                    senderConfigured: true,
                    credentialsConfigured: true,
                    templates: [
                        {
                            eventType: "appointment_confirmation",
                            name: "Confirmación de cita",
                            purpose: "Confirmar que la cita fue creada.",
                            configured: true,
                            configurationStatus: "Configured",
                            providerStatus: "Unknown",
                            content: null,
                            language: null,
                        },
                        {
                            eventType: "appointment_reminder",
                            name: "Recordatorio de cita",
                            purpose: "Recordar una cita programada.",
                            configured: true,
                            configurationStatus: "Configured",
                            providerStatus: "Unknown",
                            content: null,
                            language: null,
                        },
                    ],
                },
            }),
        });

        expect(html).toContain("Tipos compatibles");
        expect(html).toContain("Confirmación de cita");
        expect(html).toContain("Recordatorio de cita");
        expect(html).toContain("Nombre configurado");
        expect(html).toContain("Aprobación en Meta");
        expect(html).toContain("No consultada");
        expect(html).toContain("Buscar plantillas por nombre o propósito");
        expect(html).not.toContain("HX");
        expect(html).not.toContain("Nueva plantilla");
    });

    test("renders persisted chatbot draft data and explains its publication state", () => {
        const html = pug.renderFile("views/admin/whatsapp.pug", {
            pageTitle: "WhatsApp y chatbot | SaludVital",
            adminName: "Administradora",
            whatsapp: createOverviewData({
                selectedTab: "flows",
                chatbotFlows: [
                    {
                        id: 9,
                        versionId: 20,
                        version: 2,
                        name: "Flujo configurado",
                        status: "Draft",
                        isActive: false,
                        description: "Definición almacenada",
                        definition: {
                            startStepId: "welcome",
                            steps: [
                                { id: "welcome", type: "message", text: "Hola", nextStepId: null },
                            ],
                        },
                    },
                ],
            }),
        });

        expect(html).toContain("Flujo configurado");
        expect(html).toContain("Versión 2 · 1 pasos");
        expect(html).toContain("Borrador");
        expect(html).toContain("Un borrador no cambia las respuestas");
        expect(html).not.toContain("Activar flujo");
    });
});
