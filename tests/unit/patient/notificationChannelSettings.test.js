import { beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.unstable_mockModule("../../../config/database.js", () => ({
    default: { transaction: jest.fn(async (callback) => callback({ id: "transaction" })) },
}));
jest.unstable_mockModule("../../../src/models/associations.js", () => ({
    AppointmentHistory: { findAll: jest.fn() },
    Doctor: { findByPk: jest.fn() },
    Notification: {},
    NotificationPreference: { findAll: jest.fn(), upsert: jest.fn() },
    Patient: { findOne: jest.fn(), findByPk: jest.fn() },
    PatientAppointmentHistoryRead: { bulkCreate: jest.fn() },
    Specialities: { findByPk: jest.fn() },
}));

const { default: database } = await import("../../../config/database.js");
const { NotificationPreference, Patient } = await import("../../../src/models/associations.js");
const { updatePatientNotificationChannel, updatePatientNotificationPreferences } =
    await import("../../../src/modules/patient/services/notificationService.js");

describe("patient notification channel settings", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Patient.findOne.mockResolvedValue({
            id: 17,
            phone: "3112223344",
            phone_verified_at: new Date("2026-11-01T15:00:00.000Z"),
            notification_phone: "+573112223344",
            update: jest.fn().mockResolvedValue(undefined),
        });
        NotificationPreference.findAll.mockResolvedValue([]);
        NotificationPreference.upsert.mockResolvedValue(undefined);
    });

    test("saves a channel switch across the supported appointment notification events", async () => {
        await expect(updatePatientNotificationChannel(91, "WhatsApp", true)).resolves.toEqual({
            channelStates: { WhatsApp: true, SMS: true, Email: false },
        });

        expect(Patient.findOne).toHaveBeenCalledWith({
            where: { user_id: 91 },
            attributes: ["id", "phone", "phone_verified_at", "notification_phone"],
        });
        expect(database.transaction).toHaveBeenCalledTimes(1);
        expect(NotificationPreference.upsert).toHaveBeenCalledTimes(9);
        expect(NotificationPreference.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                patient_id: 17,
                channel: "WhatsApp",
                event_type: "appointment_reminder",
                is_enabled: true,
            }),
            { transaction: { id: "transaction" } },
        );
    });

    test("does not allow disabling the patient's only active channel", async () => {
        NotificationPreference.findAll.mockResolvedValue(
            ["WhatsApp", "SMS", "Email"].flatMap((channel) =>
                ["appointment_reminder", "appointment_reschedule", "appointment_cancellation"].map(
                    (eventType) => ({
                        channel,
                        event_type: eventType,
                        is_enabled: channel === "WhatsApp",
                    }),
                ),
            ),
        );

        await expect(updatePatientNotificationChannel(91, "WhatsApp", false)).rejects.toMatchObject(
            {
                status: 400,
            },
        );
        expect(NotificationPreference.upsert).not.toHaveBeenCalled();
        expect(database.transaction).not.toHaveBeenCalled();
    });

    test("rejects unsupported channels and non-boolean values", async () => {
        await expect(updatePatientNotificationChannel(91, "Messenger", true)).rejects.toMatchObject(
            {
                status: 400,
            },
        );
        await expect(updatePatientNotificationChannel(91, "SMS", "true")).rejects.toMatchObject({
            status: 400,
        });
        expect(Patient.findOne).not.toHaveBeenCalled();
    });

    test("does not enable SMS before the profile phone is verified", async () => {
        Patient.findOne.mockResolvedValueOnce({
            id: 17,
            phone: "3112223344",
            phone_verified_at: null,
            notification_phone: "+573112223344",
        });

        await expect(updatePatientNotificationChannel(91, "SMS", true)).rejects.toMatchObject({
            status: 400,
            message: expect.stringContaining("verifica el celular de tu perfil"),
        });

        expect(NotificationPreference.upsert).not.toHaveBeenCalled();
    });

    test("does not enable SMS for a destination different from the verified profile phone", async () => {
        Patient.findOne.mockResolvedValueOnce({
            id: 17,
            phone: "3112223344",
            phone_verified_at: new Date("2026-11-01T15:00:00.000Z"),
            notification_phone: "+573155667788",
        });

        await expect(updatePatientNotificationChannel(91, "SMS", true)).rejects.toMatchObject({
            status: 400,
        });

        expect(NotificationPreference.upsert).not.toHaveBeenCalled();
    });

    test("rejects SMS activation in the full preference save when the destination is unverified", async () => {
        Patient.findOne.mockResolvedValueOnce({
            id: 17,
            phone: "3112223344",
            phone_verified_at: null,
            notification_phone: "+573112223344",
            update: jest.fn().mockResolvedValue(undefined),
        });
        const preferences = ["WhatsApp", "SMS", "Email"].flatMap((channel) =>
            ["appointment_reminder", "appointment_reschedule", "appointment_cancellation"].map(
                (eventType) => ({ channel, eventType, isEnabled: channel === "SMS" }),
            ),
        );

        await expect(
            updatePatientNotificationPreferences(91, preferences, {
                smsPhone: "+573112223344",
                whatsappPhone: "+573155667788",
                email: "patient@example.com",
            }),
        ).rejects.toMatchObject({ status: 400 });

        expect(database.transaction).not.toHaveBeenCalled();
        expect(NotificationPreference.upsert).not.toHaveBeenCalled();
    });
});
