import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createHmac } from "node:crypto";

const operators = { gt: Symbol("gt"), gte: Symbol("gte"), in: Symbol("in") };
const mockPatient = { findOne: jest.fn() };
const mockPhoneVerification = {
    count: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
};
const mockDatabase = { transaction: jest.fn() };
const mockSms = { sendSms: jest.fn() };
const mockTransaction = { LOCK: { UPDATE: "UPDATE" } };

jest.unstable_mockModule("sequelize", () => ({ Op: operators }));
jest.unstable_mockModule("../../config/database.js", () => ({ default: mockDatabase }));
jest.unstable_mockModule("../../src/models/associations.js", () => ({ Patient: mockPatient }));
jest.unstable_mockModule("../../src/models/PatientPhoneVerification.js", () => ({
    default: mockPhoneVerification,
}));
jest.unstable_mockModule("../../src/modules/patient/services/smsService.js", () => mockSms);

const { requestPatientPhoneVerification, verifyPatientPhone } =
    await import("../../src/modules/patient/services/patientPhoneVerificationService.js");

const verificationSecret = "test-whatsapp-verification-secret";

function createCodeHash(code) {
    return createHmac("sha256", verificationSecret)
        .update(`patient-phone-verification:${code}`)
        .digest("hex");
}

describe("patient phone verification service", () => {
    let patient;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.WHATSAPP_VERIFICATION_SECRET = verificationSecret;
        process.env.INALAMBRIA_API_KEY = "test-inalambria-api-key";
        patient = {
            id: 12,
            user_id: 42,
            phone: "3114263668",
            phone_verified_at: null,
            update: jest.fn().mockResolvedValue(undefined),
        };
        mockDatabase.transaction.mockImplementation((callback) => callback(mockTransaction));
        mockPatient.findOne.mockResolvedValue(patient);
        mockPhoneVerification.findOne.mockResolvedValue(null);
        mockPhoneVerification.count.mockResolvedValue(0);
        mockPhoneVerification.update.mockResolvedValue([1]);
        mockPhoneVerification.create.mockImplementation(async (attributes) => ({
            id: 45,
            update: jest.fn().mockResolvedValue(undefined),
            ...attributes,
        }));
        mockSms.sendSms.mockResolvedValue({ id: "sms-job-id" });
    });

    test("sends a short-lived code and stores only its keyed hash", async () => {
        await requestPatientPhoneVerification(patient.user_id);

        const [challenge] = mockPhoneVerification.create.mock.calls[0];
        const code = mockSms.sendSms.mock.calls[0][0].body.match(/\b(\d{6})\b/)[1];
        expect(mockSms.sendSms).toHaveBeenCalledWith({
            to: "+573114263668",
            body: expect.stringContaining(code),
        });
        expect(challenge.phone).toBe("+573114263668");
        expect(challenge.code_hash).toBe(createCodeHash(code));
        expect(challenge.code_hash).not.toContain(code);
        expect(challenge.expires_at.getTime()).toBeGreaterThan(Date.now());
    });

    test("persists failed attempts before returning the validation error", async () => {
        const challenge = {
            attempt_count: 0,
            code_hash: createCodeHash("654321"),
            phone: "+573114263668",
            update: jest.fn().mockResolvedValue(undefined),
        };
        mockPhoneVerification.findOne.mockResolvedValue(challenge);

        await expect(verifyPatientPhone(patient.user_id, "123456")).rejects.toMatchObject({
            status: 400,
        });

        expect(challenge.update).toHaveBeenCalledWith(
            { attempt_count: 1 },
            { transaction: mockTransaction },
        );
        expect(patient.update).not.toHaveBeenCalled();
    });

    test("invalidates the phone challenge on the fifth incorrect attempt", async () => {
        const challenge = {
            attempt_count: 4,
            code_hash: createCodeHash("654321"),
            phone: "+573114263668",
            update: jest.fn().mockResolvedValue(undefined),
        };
        mockPhoneVerification.findOne.mockResolvedValue(challenge);

        await expect(verifyPatientPhone(patient.user_id, "123456")).rejects.toMatchObject({
            status: 400,
        });

        expect(challenge.update).toHaveBeenCalledWith(
            expect.objectContaining({ attempt_count: 5, invalidated_at: expect.any(Date) }),
            { transaction: mockTransaction },
        );
    });

    test("marks the patient phone verified after a valid code", async () => {
        const challenge = {
            attempt_count: 0,
            code_hash: createCodeHash("654321"),
            phone: "+573114263668",
            update: jest.fn().mockResolvedValue(undefined),
        };
        mockPhoneVerification.findOne.mockResolvedValue(challenge);

        await expect(verifyPatientPhone(patient.user_id, "654321")).resolves.toEqual({
            verified: true,
        });

        expect(challenge.update).toHaveBeenCalledWith(
            expect.objectContaining({
                verified_at: expect.any(Date),
                invalidated_at: expect.any(Date),
            }),
            { transaction: mockTransaction },
        );
        expect(patient.update).toHaveBeenCalledWith(
            { phone_verified_at: expect.any(Date) },
            { transaction: mockTransaction },
        );
    });
});
