import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const transaction = { LOCK: { UPDATE: "UPDATE" } };

jest.unstable_mockModule("../../config/database.js", () => ({
    default: { transaction: jest.fn(async (callback) => callback(transaction)) },
}));
jest.unstable_mockModule("../../src/models/associations.js", () => ({
    Appointment: { findAll: jest.fn() },
    AppointmentStatus: { findOne: jest.fn() },
    Doctor: { findAll: jest.fn(), findByPk: jest.fn() },
    DoctorAvailability: {},
    DoctorScheduleException: {
        create: jest.fn(),
        destroy: jest.fn(),
        findAll: jest.fn(),
        findByPk: jest.fn(),
    },
    User: { findByPk: jest.fn() },
}));
jest.unstable_mockModule("../../src/models/AuditLog.js", () => ({
    default: { create: jest.fn() },
}));
jest.unstable_mockModule(
    "../../src/modules/admin/services/adminDoctorScheduleConfigurationService.js",
    () => ({
        cancelImpactedAppointments: jest.fn(),
        formatScheduleCancellationDetails: jest.fn(),
    }),
);

const database = (await import("../../config/database.js")).default;
const models = await import("../../src/models/associations.js");
const AuditLog = (await import("../../src/models/AuditLog.js")).default;
const scheduleConfiguration =
    await import("../../src/modules/admin/services/adminDoctorScheduleConfigurationService.js");
const {
    createAdminDoctorScheduleException,
    getAdminDoctorScheduleExceptions,
    updateAdminDoctorScheduleException,
    updateAdminDoctorScheduleExceptionStatus,
    deleteAdminDoctorScheduleException,
} = await import("../../src/modules/admin/services/adminDoctorScheduleExceptionService.js");

const input = {
    doctorId: "7",
    type: "Unavailable",
    reason: "Permiso personal",
    startAt: "2030-10-28T08:00",
    endAt: "2030-10-28T12:00",
};

function createRecord(overrides = {}) {
    const record = {
        id: 21,
        doctor_id: 7,
        start_at: new Date("2030-10-28T13:00:00.000Z"),
        end_at: new Date("2030-10-28T17:00:00.000Z"),
        exception_type: "Unavailable",
        reason: "Permiso personal",
        is_active: true,
        ...overrides,
    };
    record.update = jest.fn(async (values) => {
        Object.assign(record, values);
        return record;
    });
    record.destroy = jest.fn(async () => record);
    return record;
}

function setDefaults() {
    models.Doctor.findByPk.mockResolvedValue({ id: 7 });
    models.User.findByPk.mockResolvedValue({ id: 12, email: "admin@saludvital.co" });
    models.AppointmentStatus.findOne.mockResolvedValue({ id: 2 });
    models.Appointment.findAll.mockResolvedValue([]);
    models.DoctorScheduleException.findAll.mockResolvedValue([]);
    models.DoctorScheduleException.findByPk.mockResolvedValue(createRecord());
    models.DoctorScheduleException.create.mockImplementation(async (values) => ({
        id: 31,
        ...values,
    }));
    models.Doctor.findAll.mockResolvedValue([{ id: 7, display_name: "Dra. Ana Torres" }]);
    AuditLog.create.mockResolvedValue({ id: 80 });
    scheduleConfiguration.cancelImpactedAppointments.mockResolvedValue({
        cancelledCount: 0,
        queuedNotificationCount: 0,
    });
    scheduleConfiguration.formatScheduleCancellationDetails.mockReturnValue(null);
}

describe("admin doctor schedule exception service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        setDefaults();
    });

    test("lists real exceptions and active doctors with the requested status filter", async () => {
        const exception = createRecord({ doctor: { display_name: "Dra. Ana Torres" } });
        models.DoctorScheduleException.findAll.mockResolvedValue([exception]);

        const result = await getAdminDoctorScheduleExceptions({ status: "inactive" });

        expect(models.DoctorScheduleException.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: { is_active: false } }),
        );
        expect(result.exceptions[0]).toMatchObject({
            id: 21,
            doctorName: "Dra. Ana Torres",
            type: "Unavailable",
            isActive: true,
        });
        expect(result.doctors).toEqual([{ id: 7, name: "Dra. Ana Torres" }]);
    });

    test("requires reviewing affected appointments before creating an exception", async () => {
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 91,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
            },
        ]);

        await expect(createAdminDoctorScheduleException(12, input)).rejects.toMatchObject({
            statusCode: 409,
            requiresConfirmation: true,
            affectedAppointments: [expect.objectContaining({ id: 91 })],
        });
        expect(models.DoctorScheduleException.create).not.toHaveBeenCalled();

        const result = await createAdminDoctorScheduleException(12, {
            ...input,
            confirmImpact: true,
        });

        expect(models.DoctorScheduleException.create).toHaveBeenCalledWith(
            expect.objectContaining({
                doctor_id: 7,
                exception_type: "Unavailable",
                reason: "Permiso personal",
                is_active: true,
            }),
            { transaction, validate: true },
        );
        expect(result.affectedAppointmentsReviewed).toBe(1);
        expect(result.message).toContain("creó correctamente");
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({ action: "AdminDoctorScheduleExceptionCreated" }),
            { transaction },
        );
        expect(models.Appointment.update).toBeUndefined();
    });

    test("updates exception values after confirmation without modifying appointments", async () => {
        const record = createRecord();
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 92,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
            },
        ]);

        const result = await updateAdminDoctorScheduleException(12, 21, {
            ...input,
            reason: "Vacaciones",
            confirmImpact: true,
        });

        expect(record.update).toHaveBeenCalledWith(
            expect.objectContaining({ reason: "Vacaciones", exception_type: "Unavailable" }),
            { transaction, validate: true },
        );
        expect(result.affectedAppointmentsReviewed).toBe(1);
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({ action: "AdminDoctorScheduleExceptionUpdated" }),
            { transaction },
        );
        expect(models.Appointment.update).toBeUndefined();
    });

    test("deletes an exception and keeps its previous values in the audit log", async () => {
        const record = createRecord();
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);

        const result = await deleteAdminDoctorScheduleException(12, 21);

        expect(record.destroy).toHaveBeenCalledWith({ transaction });
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
                action: "AdminDoctorScheduleExceptionDeleted",
                changes: {
                    before: {
                        doctorId: 7,
                        startAt: "2030-10-28T13:00:00.000Z",
                        endAt: "2030-10-28T17:00:00.000Z",
                        type: "Unavailable",
                        reason: "Permiso personal",
                        isActive: true,
                    },
                    after: null,
                },
            }),
            { transaction },
        );
        expect(result).toMatchObject({
            message: "La excepción se eliminó correctamente.",
            affectedAppointmentsReviewed: 0,
            cancelledAppointmentsCount: 0,
        });
    });

    test("does not delete an exception when affected appointments still need review", async () => {
        const record = createRecord();
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 97,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
            },
        ]);

        await expect(deleteAdminDoctorScheduleException(12, 21)).rejects.toMatchObject({
            statusCode: 409,
            requiresConfirmation: true,
            affectedAppointments: [expect.objectContaining({ id: 97 })],
        });

        expect(record.destroy).not.toHaveBeenCalled();
        expect(AuditLog.create).not.toHaveBeenCalled();
        expect(scheduleConfiguration.cancelImpactedAppointments).not.toHaveBeenCalled();
    });

    test("requires exact review before deleting additional availability and cancelling its appointments", async () => {
        const record = createRecord({ exception_type: "AdditionalAvailability" });
        const appointment = {
            id: 98,
            doctor_id: 7,
            start_at: new Date("2030-10-28T14:00:00.000Z"),
            end_at: new Date("2030-10-28T14:30:00.000Z"),
            update: jest.fn(),
        };
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([appointment]);
        scheduleConfiguration.cancelImpactedAppointments.mockResolvedValue({
            cancelledCount: 1,
            queuedNotificationCount: 1,
        });

        await expect(
            deleteAdminDoctorScheduleException(12, 21, {
                confirmImpact: true,
                confirmedAppointmentIds: [97],
            }),
        ).rejects.toMatchObject({
            statusCode: 409,
            requiresConfirmation: true,
            willCancelAppointments: true,
            affectedAppointments: [expect.objectContaining({ id: 98 })],
        });
        expect(record.destroy).not.toHaveBeenCalled();
        expect(scheduleConfiguration.cancelImpactedAppointments).not.toHaveBeenCalled();

        const result = await deleteAdminDoctorScheduleException(12, 21, {
            confirmImpact: true,
            confirmedAppointmentIds: [98],
        });

        expect(scheduleConfiguration.cancelImpactedAppointments).toHaveBeenCalledWith(
            { id: 12, email: "admin@saludvital.co" },
            [appointment],
            transaction,
            {
                reason: "La cita se canceló porque el administrador eliminó la disponibilidad adicional del médico.",
                auditCause: "AdditionalAvailabilityDeleted",
            },
        );
        expect(record.destroy).toHaveBeenCalledWith({ transaction });
        expect(result).toMatchObject({
            cancelledAppointmentsCount: 1,
            queuedNotificationCount: 1,
        });
    });

    test("returns not found when the exception to delete does not exist", async () => {
        models.DoctorScheduleException.findByPk.mockResolvedValue(null);

        await expect(deleteAdminDoctorScheduleException(12, 404)).rejects.toMatchObject({
            statusCode: 404,
        });
        expect(AuditLog.create).not.toHaveBeenCalled();
    });

    test("deactivates and reactivates without deleting the exception", async () => {
        const record = createRecord();
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);

        const result = await updateAdminDoctorScheduleExceptionStatus(12, 21, {
            isActive: false,
        });

        expect(record.update).toHaveBeenCalledWith(
            { is_active: false },
            { transaction, validate: true },
        );
        expect(result.exception.isActive).toBe(false);
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({ action: "AdminDoctorScheduleExceptionDeactivated" }),
            { transaction },
        );
        expect(database.transaction).toHaveBeenCalled();
    });

    test("requires explicit review before cancelling appointments when additional availability is deactivated", async () => {
        const record = createRecord({ exception_type: "AdditionalAvailability" });
        const appointment = {
            id: 93,
            doctor_id: 7,
            start_at: new Date("2030-10-28T14:00:00.000Z"),
            end_at: new Date("2030-10-28T14:30:00.000Z"),
            update: jest.fn(),
        };
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([appointment]);
        scheduleConfiguration.cancelImpactedAppointments.mockResolvedValue({
            cancelledCount: 1,
            queuedNotificationCount: 2,
        });
        scheduleConfiguration.formatScheduleCancellationDetails.mockReturnValue(
            "Se canceló 1 cita. Notificaciones encoladas: 2.",
        );

        await expect(
            updateAdminDoctorScheduleExceptionStatus(12, 21, { isActive: false }),
        ).rejects.toMatchObject({
            statusCode: 409,
            requiresConfirmation: true,
            willCancelAppointments: true,
            affectedAppointments: [expect.objectContaining({ id: 93 })],
        });

        expect(record.update).not.toHaveBeenCalled();
        expect(scheduleConfiguration.cancelImpactedAppointments).not.toHaveBeenCalled();

        const result = await updateAdminDoctorScheduleExceptionStatus(12, 21, {
            isActive: false,
            confirmImpact: true,
            confirmedAppointmentIds: [93],
        });

        expect(scheduleConfiguration.cancelImpactedAppointments).toHaveBeenCalledWith(
            { id: 12, email: "admin@saludvital.co" },
            [appointment],
            transaction,
            {
                reason: "La cita se canceló porque el administrador desactivó la disponibilidad adicional del médico.",
                auditCause: "AdditionalAvailabilityDeactivated",
            },
        );
        expect(result).toMatchObject({
            cancelledAppointmentsCount: 1,
            queuedNotificationCount: 2,
            cancellationDetails: "Se canceló 1 cita. Notificaciones encoladas: 2.",
        });
        expect(record.update).toHaveBeenCalledWith(
            { is_active: false },
            { transaction, validate: true },
        );
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({ action: "AdminDoctorScheduleExceptionDeactivated" }),
            { transaction },
        );
    });

    test("does not automatically cancel appointments when an Unavailable exception is deactivated", async () => {
        const record = createRecord({ exception_type: "Unavailable" });
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 94,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
            },
        ]);

        await expect(
            updateAdminDoctorScheduleExceptionStatus(12, 21, { isActive: false }),
        ).rejects.toMatchObject({ requiresConfirmation: true });
        expect(scheduleConfiguration.cancelImpactedAppointments).not.toHaveBeenCalled();
        expect(record.update).not.toHaveBeenCalled();
    });

    test("requests a fresh review if affected appointments change before confirmation", async () => {
        const record = createRecord({ exception_type: "AdditionalAvailability" });
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 96,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
            },
        ]);

        await expect(
            updateAdminDoctorScheduleExceptionStatus(12, 21, {
                isActive: false,
                confirmImpact: true,
                confirmedAppointmentIds: [95],
            }),
        ).rejects.toMatchObject({
            requiresConfirmation: true,
            willCancelAppointments: true,
            affectedAppointments: [expect.objectContaining({ id: 96 })],
        });

        expect(record.update).not.toHaveBeenCalled();
        expect(scheduleConfiguration.cancelImpactedAppointments).not.toHaveBeenCalled();
    });

    test("propagates cancellation failures so the exception transaction can roll back", async () => {
        const record = createRecord({ exception_type: "AdditionalAvailability" });
        models.DoctorScheduleException.findByPk.mockResolvedValue(record);
        models.Appointment.findAll.mockResolvedValue([
            {
                id: 95,
                doctor_id: 7,
                start_at: new Date("2030-10-28T14:00:00.000Z"),
                end_at: new Date("2030-10-28T14:30:00.000Z"),
                update: jest.fn(),
            },
        ]);
        scheduleConfiguration.cancelImpactedAppointments.mockRejectedValue(
            new Error("notification queue unavailable"),
        );

        await expect(
            updateAdminDoctorScheduleExceptionStatus(12, 21, {
                isActive: false,
                confirmImpact: true,
                confirmedAppointmentIds: [95],
            }),
        ).rejects.toThrow("notification queue unavailable");
        expect(database.transaction).toHaveBeenCalled();
    });

    test.each([
        [{ ...input, type: "Vacation" }, "tipo de excepción"],
        [{ ...input, startAt: "2030-10-28T08:15" }, "incrementos de 30 minutos"],
        [{ ...input, endAt: "2030-10-28T08:00" }, "posterior al inicio"],
        [{ ...input, reason: " " }, "descripción es obligatoria"],
    ])("rejects unsupported or invalid exception values", async (invalidInput, message) => {
        await expect(createAdminDoctorScheduleException(12, invalidInput)).rejects.toThrow(message);
        expect(database.transaction).not.toHaveBeenCalled();
    });
});
