import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Op } from "sequelize";
import database from "../../../../config/database.js";
import { Patient } from "../../../models/associations.js";
import PatientPhoneVerification from "../../../models/PatientPhoneVerification.js";
import { sendSms } from "./smsService.js";

const VERIFICATION_TTL_MS = 5 * 60 * 1000;
const SEND_COOLDOWN_MS = 60 * 1000;
const HOURLY_REQUEST_LIMIT = 5;
const MAX_CODE_ATTEMPTS = 5;

function phoneVerificationError(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function getVerificationSecret() {
    const secret = process.env.WHATSAPP_VERIFICATION_SECRET?.trim();
    if (!secret || /^(replace_with|your_|change_me|changeme|placeholder\b)/i.test(secret)) {
        throw phoneVerificationError("La verificación del celular no está disponible.", 503);
    }
    return secret;
}

function getColombianPhone(value) {
    if (typeof value !== "string") return null;
    const rawDigits = value.replaceAll(/\D/g, "");
    const digits =
        rawDigits.length === 12 && rawDigits.startsWith("57") ? rawDigits.slice(2) : rawDigits;
    if (!/^3\d{9}$/.test(digits)) return null;
    return `+57${digits}`;
}

function createCodeHash(code) {
    return createHmac("sha256", getVerificationSecret())
        .update(`patient-phone-verification:${code}`)
        .digest("hex");
}

function hashMatches(code, expectedHash) {
    const actual = Buffer.from(createCodeHash(code), "hex");
    const expected = Buffer.from(expectedHash, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function requestPatientPhoneVerification(userId) {
    const now = new Date();
    const phoneVerification = await database.transaction(async (transaction) => {
        const patient = await Patient.findOne({
            where: { user_id: userId },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!patient) throw phoneVerificationError("No encontramos el perfil del paciente.", 404);
        if (patient.phone_verified_at) return { alreadyVerified: true };

        const phone = getColombianPhone(patient.phone);
        if (!phone) {
            throw phoneVerificationError(
                "Actualiza tu celular con un número móvil colombiano válido antes de verificarlo.",
            );
        }

        const hourlyCutoff = new Date(now.getTime() - 60 * 60 * 1000);
        const recentRequest = await PatientPhoneVerification.findOne({
            where: {
                patient_id: patient.id,
                created_at: { [Op.gte]: new Date(now.getTime() - SEND_COOLDOWN_MS) },
            },
            order: [["created_at", "DESC"]],
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (recentRequest) {
            throw phoneVerificationError(
                "Espera un minuto antes de solicitar otro código de verificación.",
                429,
            );
        }

        const hourlyRequestCount = await PatientPhoneVerification.count({
            where: { patient_id: patient.id, created_at: { [Op.gte]: hourlyCutoff } },
            transaction,
        });
        if (hourlyRequestCount >= HOURLY_REQUEST_LIMIT) {
            throw phoneVerificationError(
                "Alcanzaste el límite de solicitudes. Inténtalo más tarde.",
                429,
            );
        }

        const code = String(randomInt(100000, 1000000));
        await PatientPhoneVerification.update(
            { invalidated_at: now },
            {
                where: {
                    patient_id: patient.id,
                    verified_at: null,
                    invalidated_at: null,
                },
                transaction,
            },
        );
        const challenge = await PatientPhoneVerification.create(
            {
                patient_id: patient.id,
                phone,
                code_hash: createCodeHash(code),
                expires_at: new Date(now.getTime() + VERIFICATION_TTL_MS),
                attempt_count: 0,
                send_status: "Pending",
                verified_at: null,
                invalidated_at: null,
                created_at: now,
            },
            { transaction },
        );
        return { challenge, code, phone };
    });

    if (phoneVerification.alreadyVerified) return { alreadyVerified: true };

    try {
        await sendSms({
            to: phoneVerification.phone,
            body: `SaludVital: tu código para verificar el celular es ${phoneVerification.code}. Vence en 5 minutos. No lo compartas.`,
        });
        await phoneVerification.challenge.update({ send_status: "Accepted" });
    } catch (error) {
        const sendStatus = error.deliveryOutcome === "unknown" ? "Unknown" : "Rejected";
        await phoneVerification.challenge.update({ send_status: sendStatus });
        if (sendStatus === "Unknown") {
            throw phoneVerificationError(
                "No pudimos confirmar el envío. Espera un minuto antes de solicitar otro código.",
                503,
            );
        }
        throw phoneVerificationError(
            "No pudimos solicitar el código por SMS. Inténtalo más tarde.",
            503,
        );
    }

    return { alreadyVerified: false };
}

export async function verifyPatientPhone(userId, submittedCode) {
    const now = new Date();
    const code = typeof submittedCode === "string" ? submittedCode.trim() : "";
    const result = await database.transaction(async (transaction) => {
        const patient = await Patient.findOne({
            where: { user_id: userId },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!patient) throw phoneVerificationError("No encontramos el perfil del paciente.", 404);
        if (patient.phone_verified_at) return { verified: true };

        const challenge = await PatientPhoneVerification.findOne({
            where: {
                patient_id: patient.id,
                verified_at: null,
                invalidated_at: null,
                send_status: { [Op.in]: ["Accepted", "Unknown"] },
                expires_at: { [Op.gt]: now },
            },
            order: [["created_at", "DESC"]],
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!challenge) {
            return {
                error: phoneVerificationError(
                    "El código no es válido o venció. Solicita uno nuevo.",
                    410,
                ),
            };
        }

        if (challenge.attempt_count >= MAX_CODE_ATTEMPTS) {
            await challenge.update({ invalidated_at: now }, { transaction });
            return {
                error: phoneVerificationError(
                    "El código no es válido o venció. Solicita uno nuevo.",
                    410,
                ),
            };
        }

        const currentPhone = getColombianPhone(patient.phone);
        const matches = /^\d{6}$/.test(code) && hashMatches(code, challenge.code_hash);
        if (!matches || currentPhone !== challenge.phone) {
            const attemptCount = challenge.attempt_count + 1;
            await challenge.update(
                {
                    attempt_count: attemptCount,
                    ...(attemptCount >= MAX_CODE_ATTEMPTS ? { invalidated_at: now } : {}),
                },
                { transaction },
            );
            return {
                error: phoneVerificationError(
                    attemptCount >= MAX_CODE_ATTEMPTS
                        ? "Alcanzaste el máximo de intentos. Solicita un código nuevo más tarde."
                        : "El código no coincide. Revisa el mensaje e inténtalo de nuevo.",
                    400,
                ),
            };
        }

        await challenge.update({ verified_at: now, invalidated_at: now }, { transaction });
        await patient.update({ phone_verified_at: now }, { transaction });
        return { verified: true };
    });

    if (result.error) throw result.error;
    return result;
}
