import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const gte = Symbol("gte");
const lt = Symbol("lt");
const inValues = Symbol("in");
const like = Symbol("like");
const or = Symbol("or");
const and = Symbol("and");
const literal = jest.fn((value) => ({ literal: value }));

jest.unstable_mockModule("sequelize", () => ({
    col: jest.fn((value) => value),
    fn: jest.fn((...values) => values),
    literal,
    where: jest.fn((...values) => values),
    Op: { gte, lt, in: inValues, like, or, and },
}));
jest.unstable_mockModule("../../src/models/associations.js", () => ({
    Notification: { findAll: jest.fn(), findAndCountAll: jest.fn() },
    Patient: {},
}));

const { Notification } = await import("../../src/models/associations.js");
const { getAdminNotificationDashboard } =
    await import("../../src/modules/admin/services/adminNotificationDashboardService.js");

function notificationRow(overrides = {}) {
    const row = {
        id: 7,
        recipient_address: "+573137498332",
        event_type: "appointment_reminder",
        channel: "WhatsApp",
        status: "Sent",
        provider_delivery_status: "delivered",
        created_at: new Date("2026-10-30T15:00:00.000Z"),
        updated_at: new Date("2026-10-30T15:01:00.000Z"),
        sent_at: new Date("2026-10-30T15:00:30.000Z"),
        patient: { first_name: "María", last_name: "López" },
        payload: { appointmentReason: "Sensitive free text" },
        provider_message_id: "private-provider-id",
        last_error: "private error details",
        payloadDate: "31 de octubre de 2026",
        payloadTime: "7:30 a. m.",
        ...overrides,
    };
    return { get: () => row };
}

describe("administrator notification dashboard service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Notification.findAll.mockResolvedValue([
            {
                status: "Sent",
                channel: "WhatsApp",
                provider_delivery_status: "delivered",
                count: "2",
            },
            { status: "Sent", channel: "WhatsApp", provider_delivery_status: "read", count: "1" },
            { status: "Failed", channel: "SMS", provider_delivery_status: "failed", count: "1" },
            { status: "Failed", channel: "Email", provider_delivery_status: null, count: "1" },
            { status: "Pending", channel: "Email", provider_delivery_status: null, count: "2" },
            { status: "Processing", channel: "SMS", provider_delivery_status: null, count: "1" },
            { status: "Sent", channel: "WhatsApp", provider_delivery_status: "sent", count: "1" },
            { status: "Sent", channel: "Email", provider_delivery_status: null, count: "1" },
            { status: "Cancelled", channel: "Email", provider_delivery_status: null, count: "4" },
            {
                status: "OutcomeUnknown",
                channel: "Email",
                provider_delivery_status: null,
                count: "3",
            },
        ]);
        Notification.findAndCountAll.mockResolvedValue({
            count: 1,
            rows: [notificationRow()],
        });
    });

    test("counts persisted records without treating provider acceptance as delivery", async () => {
        const data = await getAdminNotificationDashboard({}, new Date("2026-10-30T16:00:00.000Z"));

        expect(data.summary).toEqual({ totalSent: 6, delivered: 3, failed: 2, pending: 5 });
        expect(data.period).toMatchObject({ days: 30, timeZone: "America/Bogota" });
        expect(data.deliverySemantics.delivered).toContain("Inalambria");
        expect(data.deliverySemantics.delivered).toContain("Meta");
        expect(data.deliverySemantics.delivered).toContain("correo no confirma");
        expect(Notification.findAll.mock.calls[0][0].attributes).toContain("channel");
        expect(Notification.findAll.mock.calls[0][0].group).toContain("channel");
        expect(Notification.findAll.mock.calls[0][0].where).toEqual({
            [and]: [
                {
                    created_at: {
                        [gte]: new Date("2026-10-01T05:00:00.000Z"),
                        [lt]: new Date("2026-10-31T05:00:00.000Z"),
                    },
                },
            ],
        });
    });

    test("counts only delivery states supported by each provider and channel", async () => {
        Notification.findAll.mockResolvedValue([
            {
                status: "Sent",
                channel: "WhatsApp",
                provider_delivery_status: "delivered",
                count: "2",
            },
            { status: "Sent", channel: "WhatsApp", provider_delivery_status: "read", count: "1" },
            { status: "Sent", channel: "SMS", provider_delivery_status: "delivered", count: "4" },
            { status: "Sent", channel: "SMS", provider_delivery_status: "failed", count: "2" },
            {
                status: "Failed",
                channel: "WhatsApp",
                provider_delivery_status: "failed",
                count: "1",
            },
            { status: "Sent", channel: "Email", provider_delivery_status: "delivered", count: "7" },
            { status: "Sent", channel: "Email", provider_delivery_status: "failed", count: "1" },
            { status: "Sent", channel: "SMS", provider_delivery_status: "read", count: "3" },
        ]);

        const data = await getAdminNotificationDashboard();

        expect(data.summary).toEqual({ totalSent: 21, delivered: 7, failed: 3, pending: 11 });
    });

    test.each([
        ["SMS", "delivered", "Entregado por Inalambria", "Entregada", "success"],
        ["SMS", "failed", "Fallido según Inalambria", "Fallida", "error"],
        ["WhatsApp", "read", "Leído por Meta", "Leída", "success"],
        ["Email", "delivered", "Sin confirmación final del proveedor", "Pendiente", "pending"],
    ])(
        "labels %s %s states using supported provider data",
        async (channel, status, providerStatus, deliveryStatus, tone) => {
            Notification.findAndCountAll.mockResolvedValue({
                count: 1,
                rows: [notificationRow({ channel, provider_delivery_status: status })],
            });

            const data = await getAdminNotificationDashboard();

            expect(data.rows[0]).toMatchObject({ providerStatus, deliveryStatus, tone });
        },
    );

    test("masks destinations and excludes message payload, provider IDs, and error data", async () => {
        const data = await getAdminNotificationDashboard();

        expect(data.rows[0]).toMatchObject({
            recipientName: "María López",
            maskedRecipient: "••• 8332",
            deliveryStatus: "Entregada",
            providerStatus: "Entregado por Meta",
        });
        expect(data.rows[0]).not.toHaveProperty("payload");
        expect(data.rows[0]).not.toHaveProperty("provider_message_id");
        expect(data.rows[0]).not.toHaveProperty("last_error");
        const listQuery = Notification.findAndCountAll.mock.calls[0][0];
        expect(listQuery.order[0]).toEqual([
            ["COALESCE", "Notification.sent_at", "Notification.created_at"],
            "DESC",
        ]);
        expect(listQuery.order[1]).toEqual(["id", "DESC"]);
        expect(listQuery.attributes).not.toContain("payload");
        expect(listQuery.attributes).not.toContain("provider_message_id");
        expect(listQuery.attributes).not.toContain("last_error");
    });

    test("applies combined channel, status, search, period, and pagination filters", async () => {
        Notification.findAndCountAll.mockResolvedValue({ count: 19, rows: [notificationRow()] });
        const data = await getAdminNotificationDashboard({
            channel: "WhatsApp",
            status: "delivered",
            search: "Maria",
            period: "7",
            page: "2",
        });

        const listQuery = Notification.findAndCountAll.mock.calls[0][0];
        const conditions = listQuery.where[and];
        expect(conditions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: "WhatsApp" }),
                expect.objectContaining({
                    [or]: expect.arrayContaining([
                        expect.objectContaining({
                            channel: "WhatsApp",
                            provider_delivery_status: { [inValues]: ["delivered", "read"] },
                        }),
                        expect.objectContaining({
                            channel: "SMS",
                            provider_delivery_status: "delivered",
                        }),
                    ]),
                }),
                expect.objectContaining({ [or]: expect.any(Array) }),
            ]),
        );
        expect(listQuery.limit).toBe(8);
        expect(listQuery.offset).toBe(8);
        expect(Notification.findAll.mock.calls[0][0].where[and]).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ channel: "WhatsApp" }),
                expect.objectContaining({
                    [or]: expect.arrayContaining([
                        expect.objectContaining({
                            channel: "WhatsApp",
                            provider_delivery_status: { [inValues]: ["delivered", "read"] },
                        }),
                        expect.objectContaining({
                            channel: "SMS",
                            provider_delivery_status: "delivered",
                        }),
                    ]),
                }),
            ]),
        );
        expect(data.filters).toEqual({
            period: 7,
            channel: "WhatsApp",
            status: "delivered",
            search: "Maria",
            startDate: null,
            endDate: null,
        });
        expect(data.pagination).toMatchObject({ page: 2, totalItems: 19, totalPages: 3 });
    });

    test("applies the inclusive Bogota custom date range to list and summary queries", async () => {
        const data = await getAdminNotificationDashboard({
            period: "custom",
            startDate: "2026-10-29",
            endDate: "2026-10-30",
            channel: "Email",
            status: "accepted",
            search: "recordatorio",
            page: "3",
        });
        const expectedDateCondition = {
            created_at: {
                [gte]: new Date("2026-10-29T05:00:00.000Z"),
                [lt]: new Date("2026-10-31T05:00:00.000Z"),
            },
        };

        expect(Notification.findAll.mock.calls[0][0].where[and]).toEqual(
            expect.arrayContaining([expect.objectContaining(expectedDateCondition)]),
        );
        const listQuery = Notification.findAndCountAll.mock.calls[0][0];
        expect(listQuery.where[and]).toEqual(
            expect.arrayContaining([
                expect.objectContaining(expectedDateCondition),
                expect.objectContaining({ channel: "Email" }),
                expect.objectContaining({ status: "Sent" }),
            ]),
        );
        expect(listQuery.offset).toBe(16);
        expect(data.period).toMatchObject({
            days: null,
            startDate: "2026-10-29",
            endDate: "2026-10-30",
            timeZone: "America/Bogota",
        });
    });

    test("filters uncertain outcomes without labeling them pending or failed", async () => {
        Notification.findAndCountAll.mockResolvedValue({
            count: 1,
            rows: [
                notificationRow({
                    status: "OutcomeUnknown",
                    provider_delivery_status: null,
                    sent_at: null,
                }),
            ],
        });

        const data = await getAdminNotificationDashboard({ status: "unknown" });

        expect(data.rows[0]).toMatchObject({
            applicationStatus: "Resultado incierto",
            applicationTone: "unknown",
            deliveryStatus: "Resultado incierto",
            tone: "unknown",
            failureSummary: null,
        });
        expect(Notification.findAndCountAll.mock.calls[0][0].where[and]).toEqual(
            expect.arrayContaining([expect.objectContaining({ status: "OutcomeUnknown" })]),
        );
    });

    test("returns zero metrics and a useful empty page when there are no records", async () => {
        Notification.findAll.mockResolvedValue([]);
        Notification.findAndCountAll.mockResolvedValue({ count: 0, rows: [] });

        const data = await getAdminNotificationDashboard();

        expect(data.summary).toEqual({ totalSent: 0, delivered: 0, failed: 0, pending: 0 });
        expect(data.rows).toEqual([]);
        expect(data.pagination).toMatchObject({ page: 1, totalItems: 0, totalPages: 1 });
    });

    test("corrects an out-of-range page to the last matching page", async () => {
        Notification.findAndCountAll
            .mockResolvedValueOnce({ count: 17, rows: [] })
            .mockResolvedValueOnce({ count: 17, rows: [notificationRow()] });

        const data = await getAdminNotificationDashboard({ page: "9", channel: "SMS" });

        expect(data.pagination).toMatchObject({ page: 3, totalItems: 17, totalPages: 3 });
        expect(Notification.findAndCountAll).toHaveBeenCalledTimes(2);
        expect(Notification.findAndCountAll.mock.calls[1][0].offset).toBe(16);
        expect(Notification.findAndCountAll.mock.calls[1][0].where[and]).toEqual(
            expect.arrayContaining([expect.objectContaining({ channel: "SMS" })]),
        );
    });

    test.each([
        [{ period: "14" }, "período"],
        [{ channel: "System" }, "canal"],
        [{ status: "unsupported" }, "estado"],
        [{ page: "0" }, "página"],
        [{ search: "x".repeat(101) }, "100 caracteres"],
        [{ period: "custom" }, "ambas fechas"],
        [{ startDate: "2026-10-01" }, "ambas fechas"],
        [{ startDate: "2026-02-30", endDate: "2026-03-01" }, "fecha inicial"],
        [{ startDate: "2026-11-01", endDate: "2026-10-01" }, "posterior"],
        [{ startDate: "2025-01-01", endDate: "2026-10-30" }, "366 días"],
        [{ status: ["delivered"] }, "filtros"],
        [{ page: ["2"] }, "número de página"],
    ])("rejects unsupported filters %j", async (query, expectedMessage) => {
        await expect(getAdminNotificationDashboard(query)).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringContaining(expectedMessage),
        });
    });

    test("masks email destinations without exposing the full address", async () => {
        Notification.findAndCountAll.mockResolvedValue({
            count: 1,
            rows: [
                notificationRow({
                    channel: "Email",
                    recipient_address: "patient@example.com",
                    provider_delivery_status: null,
                }),
            ],
        });

        const data = await getAdminNotificationDashboard();

        expect(data.rows[0].maskedRecipient).toBe("p•••@example.com");
        expect(data.rows[0].providerStatus).toBe("Sin confirmación final del proveedor");
    });

    test("does not reconstruct provider-managed WhatsApp template content", async () => {
        Notification.findAndCountAll.mockResolvedValue({
            count: 1,
            rows: [notificationRow({ channel: "WhatsApp" })],
        });

        const data = await getAdminNotificationDashboard();

        expect(data.rows[0].messagePreview).toBe(
            "Plantilla de WhatsApp administrada por el proveedor; texto no almacenado.",
        );
    });

    test("uses safe fixed JSON paths for appointment search and preview fields", async () => {
        await getAdminNotificationDashboard({ search: "2026-11-30" });

        const listQuery = Notification.findAndCountAll.mock.calls[0][0];
        expect(listQuery.attributes).toContainEqual([
            { literal: "JSON_UNQUOTE(JSON_EXTRACT(`Notification`.`payload`, '$.date'))" },
            "payloadDate",
        ]);
        expect(listQuery.attributes).toContainEqual([
            { literal: "JSON_UNQUOTE(JSON_EXTRACT(`Notification`.`payload`, '$.time'))" },
            "payloadTime",
        ]);
        expect(listQuery.where[and]).toEqual(expect.any(Array));
    });

    test("builds an appointment preview from the persisted non-clinical date and time", async () => {
        Notification.findAndCountAll.mockResolvedValue({
            count: 1,
            rows: [notificationRow({ channel: "Email" })],
        });

        const data = await getAdminNotificationDashboard();

        expect(data.rows[0].messagePreview).toBe(
            "SaludVital: Te recordamos tu cita el 31 de octubre de 2026 a las 7:30 a. m.",
        );
        const selectedAttributes = Notification.findAndCountAll.mock.calls[0][0].attributes;
        expect(selectedAttributes).not.toContain("payload");
        expect(selectedAttributes).not.toContain("last_error");
    });
});
