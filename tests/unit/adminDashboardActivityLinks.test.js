import pug from "pug";

describe("administrator dashboard activity links", () => {
    test("keeps audit actions separate and links sent messages to their saved details", () => {
        const html = pug.renderFile("views/admin/dashboard.pug", {
            pageTitle: "Panel administrativo",
            adminName: "Administradora de prueba",
            adminHeaderName: "Administradora de prueba",
            dashboard: {
                specialties: [],
                generatedAt: "2026-11-30T12:00:00.000Z",
                notificationAlertCount: 1,
                weeklyAppointments: [],
                metrics: {
                    registeredPatients: 0,
                    activePatients: 0,
                    appointmentsToday: 0,
                    completedAppointmentsToday: 0,
                    missedAppointmentsToday: 0,
                    activeDoctors: 0,
                    pendingWhatsAppRequests: 0,
                },
                whatsapp: {
                    integrationStatus: "Configured",
                    activeConversations: 0,
                    pendingRequests: 0,
                },
                recentActivity: [
                    {
                        id: 7,
                        actionLabel: "Cita creada",
                        moduleLabel: "Citas médicas",
                        moduleIcon: "appointment",
                        occurredAt: "2026-11-30T12:00:00.000Z",
                    },
                ],
                systemNotifications: [
                    {
                        id: 42,
                        eventType: "AppointmentConfirmed",
                        status: "Sent",
                        occurredAt: "2026-11-30T12:00:00.000Z",
                    },
                ],
            },
        });

        expect(html).toContain('href="/admin/audit"');
        expect(html).toContain('href="/admin/notifications"');
        expect(html).toContain('href="/admin/notifications?notificationId=42"');
        expect(html).toContain("Aceptada por el proveedor");
        expect(html).not.toContain("Notificación enviada");
    });
});
