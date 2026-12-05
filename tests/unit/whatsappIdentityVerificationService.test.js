import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createHmac } from "node:crypto";

const operators = { gt: Symbol("gt"), gte: Symbol("gte"), in: Symbol("in") };
const mockPatient = { findByPk: jest.fn() };
const mockVerification = {
    count: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
};
const mockConversation = { findByPk: jest.fn() };
const mockDatabase = { transaction: jest.fn() };
const mockEmail = { sendWhatsAppIdentityCode: jest.fn() };
const mockSms = { sendSms: jest.fn() };
const mockTransaction = { LOCK: { UPDATE: "UPDATE" } };

jest.unstable_mockModule("sequelize", () => ({ Op: operators }));
jest.unstable_mockModule("../../config/database.js", () => ({ default: mockDatabase }));
jest.unstable_mockModule("../../src/models/associations.js", () => ({
    Patient: mockPatient,
    WhatsAppVerification: mockVerification,
}));
jest.unstable_mockModule("../../src/models/WhatsAppConversation.js", () => ({
    default: mockConversation,
}));
jest.unstable_mockModule(
    "../../src/modules/patient/services/resendEmailService.js",
    () => mockEmail,
);
jest.unstable_mockModule("../../src/modules/patient/services/smsService.js", () => mockSms);

const { issueWhatsAppIdentityCode, verifyWhatsAppIdentityCode } =
    await import("../../src/modules/patient/services/whatsappIdentityVerificationService.js");

const verificationSecret = "test-whatsapp-verification-secret";

function createDestinationHash(channel, destination) {
    return createHmac("sha256", verificationSecret)
        .update(`whatsapp-identity-destination:${channel}:${destination.toLowerCase()}`)
        .digest("hex");
}

function createChallenge(overrides = {}) {
    return {
        id: 88,
        patient_id: 12,
        conversation_id: 5,
        provider_account_id: "phone-number",
        wa_contact_id: "573001234567",
        channel: "Email",
        destination_hash: createDestinationHash("Email", "patient@saludvital.co"),
        code_hash: "0".repeat(64),
        attempt_count: 0,
        update: jest.fn().mockResolvedValue(undefined),
        ...overrides,
    };
}

describe("WhatsApp identity verification service", () => {
    let patient;
    let conversation;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.WHATSAPP_VERIFICATION_SECRET = verificationSecret;
        process.env.RESEND_API_KEY = "test-resend-api-key";
        process.env.RESEND_FROM_EMAIL = "notificaciones@saludvital.co";
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        patient = {
            id: 12,
            phone: "3114263668",
            phone_verified_at: new Date(),
            user: {
                id: 42,
                email: "patient@saludvital.co",
                email_verified_at: new Date(),
            },
        };
        conversation = {
            id: 5,
            provider_account_id: "phone-number",
            wa_contact_id: "573001234567",
            status: "Active",
        };
        mockDatabase.transaction.mockImplementation((callback) => callback(mockTransaction));
        mockPatient.findByPk.mockResolvedValue(patient);
        mockConversation.findByPk.mockResolvedValue(conversation);
        mockVerification.findOne.mockResolvedValue(null);
        mockVerification.count.mockResolvedValue(0);
        mockVerification.update.mockResolvedValue([1]);
        mockVerification.create.mockImplementation(async (attributes) => ({
            id: 88,
            update: jest.fn().mockResolvedValue(undefined),
            ...attributes,
        }));
        mockEmail.sendWhatsAppIdentityCode.mockResolvedValue({ id: "email-provider-id" });
        mockSms.sendSms.mockResolvedValue({ id: "sms-provider-id" });
    });

    test("sends email only to the verified account email and uses an idempotency key", async () => {
        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "email",
        });

        expect(result).toEqual({ status: "sent", challengeId: 88 });
        expect(mockEmail.sendWhatsAppIdentityCode).toHaveBeenCalledWith(
            expect.objectContaining({
                to: patient.user.email,
                code: expect.stringMatching(/^\d{6}$/),
                idempotencyKey: "wa-identity-88",
            }),
        );
        expect(mockSms.sendSms).not.toHaveBeenCalled();
        expect(mockVerification.create.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                conversation_id: conversation.id,
                provider_account_id: conversation.provider_account_id,
                wa_contact_id: conversation.wa_contact_id,
                channel: "Email",
                send_status: "Pending",
            }),
        );
    });

    test("sends SMS only to a previously verified patient phone", async () => {
        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "sms",
        });

        expect(result.status).toBe("sent");
        expect(mockSms.sendSms).toHaveBeenCalledWith({
            to: "+573114263668",
            body: expect.stringMatching(/\d{6}/),
        });
        expect(mockEmail.sendWhatsAppIdentityCode).not.toHaveBeenCalled();
    });

    test("does not send SMS to a phone that has not been verified", async () => {
        patient.phone_verified_at = null;

        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "sms",
        });

        expect(result).toEqual({ status: "unavailable" });
        expect(mockSms.sendSms).not.toHaveBeenCalled();
        expect(mockVerification.create).not.toHaveBeenCalled();
    });

    test("does not issue a challenge for a different WhatsApp contact", async () => {
        mockConversation.findByPk.mockResolvedValue({
            ...conversation,
            wa_contact_id: "573009999999",
        });

        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "email",
        });

        expect(result).toEqual({ status: "unavailable" });
        expect(mockVerification.create).not.toHaveBeenCalled();
        expect(mockEmail.sendWhatsAppIdentityCode).not.toHaveBeenCalled();
    });

    test("enforces the per-patient resend cooldown", async () => {
        mockVerification.findOne.mockResolvedValueOnce({ id: 87 });

        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "email",
        });

        expect(result).toEqual({ status: "rate_limited" });
        expect(mockVerification.create).not.toHaveBeenCalled();
        expect(mockEmail.sendWhatsAppIdentityCode).not.toHaveBeenCalled();
    });

    test.each([
        ["patient", 5, 0],
        ["conversation", 0, 5],
    ])(
        "enforces the hourly request limit for the %s",
        async (_scope, patientCount, conversationCount) => {
            mockVerification.count
                .mockResolvedValueOnce(patientCount)
                .mockResolvedValueOnce(conversationCount);

            const result = await issueWhatsAppIdentityCode({
                patientId: patient.id,
                conversation,
                channel: "email",
            });

            expect(result).toEqual({ status: "rate_limited" });
            expect(mockVerification.create).not.toHaveBeenCalled();
            expect(mockEmail.sendWhatsAppIdentityCode).not.toHaveBeenCalled();
        },
    );

    test("serializes rate checks under patient and conversation row locks", async () => {
        await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "email",
        });

        expect(mockPatient.findByPk).toHaveBeenCalledWith(
            patient.id,
            expect.objectContaining({
                transaction: mockTransaction,
                lock: mockTransaction.LOCK.UPDATE,
            }),
        );
        expect(mockConversation.findByPk).toHaveBeenCalledWith(
            conversation.id,
            expect.objectContaining({
                transaction: mockTransaction,
                lock: mockTransaction.LOCK.UPDATE,
            }),
        );
    });

    test("does not allow a challenge from another conversation to be replayed", async () => {
        const otherConversation = {
            ...conversation,
            id: 6,
            wa_contact_id: "573009999999",
        };
        mockConversation.findByPk.mockResolvedValueOnce(otherConversation);

        const result = await verifyWhatsAppIdentityCode({
            patientId: patient.id,
            challengeId: 88,
            conversation: otherConversation,
            code: "123456",
        });

        expect(result).toEqual({ status: "expired" });
        expect(mockVerification.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    conversation_id: otherConversation.id,
                    wa_contact_id: otherConversation.wa_contact_id,
                }),
            }),
        );
    });

    test("rejects an expired challenge before checking its code", async () => {
        mockVerification.findOne.mockResolvedValue(null);

        const result = await verifyWhatsAppIdentityCode({
            patientId: patient.id,
            challengeId: 88,
            conversation,
            code: "123456",
        });

        expect(result).toEqual({ status: "expired" });
        const query = mockVerification.findOne.mock.calls[0][0];
        expect(query.where.expires_at[operators.gt]).toBeInstanceOf(Date);
    });

    test("does not automatically fall back when the email provider outcome is ambiguous", async () => {
        const challenge = { id: 88, update: jest.fn().mockResolvedValue(undefined) };
        const providerError = new Error("delivery outcome unknown");
        providerError.deliveryOutcome = "unknown";
        mockVerification.create.mockResolvedValueOnce(challenge);
        mockEmail.sendWhatsAppIdentityCode.mockRejectedValueOnce(providerError);

        const result = await issueWhatsAppIdentityCode({
            patientId: patient.id,
            conversation,
            channel: "email",
        });

        expect(result).toEqual({ status: "unknown", challengeId: 88 });
        expect(challenge.update).toHaveBeenCalledWith({
            send_status: "Unknown",
            invalidated_at: null,
        });
        expect(mockSms.sendSms).not.toHaveBeenCalled();
    });

    test("invalidates a challenge after the fifth incorrect code", async () => {
        const challenge = createChallenge({ attempt_count: 4 });
        mockVerification.findOne.mockResolvedValue(challenge);

        const result = await verifyWhatsAppIdentityCode({
            patientId: patient.id,
            challengeId: challenge.id,
            conversation,
            code: "123456",
        });

        expect(result).toEqual({ status: "exhausted", attemptsUsed: 5 });
        expect(challenge.update).toHaveBeenCalledWith(
            expect.objectContaining({ attempt_count: 5, invalidated_at: expect.any(Date) }),
            { transaction: mockTransaction },
        );
    });
});
