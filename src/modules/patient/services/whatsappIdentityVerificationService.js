import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Op } from "sequelize";
import database from "../../../../config/database.js";
import { Patient, WhatsAppVerification } from "../../../models/associations.js";
import WhatsAppConversation from "../../../models/WhatsAppConversation.js";
import { sendWhatsAppIdentityCode } from "./resendEmailService.js";
import { sendSms } from "./smsService.js";

const VERIFICATION_TTL_MS = 5 * 60 * 1000;
const SEND_COOLDOWN_MS = 60 * 1000;
const HOURLY_REQUEST_LIMIT = 5;
const MAX_CODE_ATTEMPTS = 5;

function verificationSecret() {
    const secret = process.env.WHATSAPP_VERIFICATION_SECRET?.trim();
    if (!secret || /^(replace_with|your_|change_me|changeme|placeholder\b)/i.test(secret)) {
        throw new Error("WhatsApp identity verification is not configured.");
    }
    return secret;
}

function createCodeHash(code) {
    return createHmac("sha256", verificationSecret())
        .update(`whatsapp-identity:${code}`)
        .digest("hex");
}

function createDestinationHash(channel, destination) {
    return createHmac("sha256", verificationSecret())
        .update(`whatsapp-identity-destination:${channel}:${destination.toLowerCase()}`)
        .digest("hex");
}

function hashMatches(code, expectedHash) {
    const actual = Buffer.from(createCodeHash(code), "hex");
    const expected = Buffer.from(expectedHash, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function destinationHashMatches(channel, destination, expectedHash) {
    const actual = Buffer.from(createDestinationHash(channel, destination), "hex");
    const expected = Buffer.from(expectedHash || "", "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function isConfigured(name) {
    const value = process.env[name]?.trim();
    return Boolean(
        value &&
        !/^(your_|replace_with|change_me|changeme|placeholder\b)/i.test(value) &&
        !/@example\.(com|org|test)\b/i.test(value),
    );
}

function normalizeColombianPhone(value) {
    if (typeof value !== "string") return null;
    const rawDigits = value.replaceAll(/\D/g, "");
    const digits =
        rawDigits.startsWith("57") && rawDigits.length === 12 ? rawDigits.slice(2) : rawDigits;
    return /^3\d{9}$/.test(digits) ? `+57${digits}` : null;
}

function getIdentityDestination(patient, channel) {
    if (channel === "Email") {
        const email = patient.user?.email;
        if (
            patient.user?.email_verified_at &&
            typeof email === "string" &&
            isConfigured("RESEND_API_KEY") &&
            isConfigured("RESEND_FROM_EMAIL")
        ) {
            return email;
        }
        return null;
    }

    const phone = normalizeColombianPhone(patient.phone);
    return phone && patient.phone_verified_at && isConfigured("INALAMBRIA_API_KEY") ? phone : null;
}

function getPatientInclude() {
    return [
        {
            association: "user",
            required: true,
            where: { is_active: true },
            attributes: ["id", "email", "email_verified_at"],
        },
    ];
}

async function lockVerificationContext({ patientId, conversation }, transaction) {
    const [patient, currentConversation] = await Promise.all([
        Patient.findByPk(patientId, {
            include: getPatientInclude(),
            transaction,
            lock: transaction.LOCK.UPDATE,
        }),
        WhatsAppConversation.findByPk(conversation.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        }),
    ]);

    if (
        !patient ||
        !currentConversation ||
        currentConversation.status !== "Active" ||
        currentConversation.provider_account_id !== conversation.provider_account_id ||
        currentConversation.wa_contact_id !== conversation.wa_contact_id
    ) {
        return null;
    }

    return { patient, conversation: currentConversation };
}

export async function issueWhatsAppIdentityCode({ patientId, conversation, channel }) {
    const now = new Date();
    const result = await database.transaction(async (transaction) => {
        const context = await lockVerificationContext({ patientId, conversation }, transaction);
        if (!context) return { status: "unavailable" };

        const normalizedChannel = channel === "sms" ? "SMS" : channel === "email" ? "Email" : null;
        const destination = normalizedChannel
            ? getIdentityDestination(context.patient, normalizedChannel)
            : null;
        if (!destination) return { status: "unavailable" };

        const hourlyCutoff = new Date(now.getTime() - 60 * 60 * 1000);
        const [recentRequest, patientRequestCount, conversationRequestCount] = await Promise.all([
            WhatsAppVerification.findOne({
                where: {
                    patient_id: context.patient.id,
                    created_at: { [Op.gte]: new Date(now.getTime() - SEND_COOLDOWN_MS) },
                },
                order: [["created_at", "DESC"]],
                transaction,
                lock: transaction.LOCK.UPDATE,
            }),
            WhatsAppVerification.count({
                where: { patient_id: context.patient.id, created_at: { [Op.gte]: hourlyCutoff } },
                transaction,
            }),
            WhatsAppVerification.count({
                where: {
                    conversation_id: context.conversation.id,
                    created_at: { [Op.gte]: hourlyCutoff },
                },
                transaction,
            }),
        ]);
        if (recentRequest) return { status: "rate_limited" };
        if (
            patientRequestCount >= HOURLY_REQUEST_LIMIT ||
            conversationRequestCount >= HOURLY_REQUEST_LIMIT
        ) {
            return { status: "rate_limited" };
        }

        await WhatsAppVerification.update(
            { invalidated_at: now },
            {
                where: {
                    patient_id: context.patient.id,
                    conversation_id: context.conversation.id,
                    verified_at: null,
                    invalidated_at: null,
                },
                transaction,
            },
        );

        const code = String(randomInt(100000, 1000000));
        const challenge = await WhatsAppVerification.create(
            {
                patient_id: context.patient.id,
                conversation_id: context.conversation.id,
                provider_account_id: context.conversation.provider_account_id,
                wa_contact_id: context.conversation.wa_contact_id,
                channel: normalizedChannel,
                destination_hash: createDestinationHash(normalizedChannel, destination),
                code_hash: createCodeHash(code),
                expires_at: new Date(now.getTime() + VERIFICATION_TTL_MS),
                attempt_count: 0,
                send_status: "Pending",
                verified_at: null,
                invalidated_at: null,
                provider_message_id: null,
                created_at: now,
            },
            { transaction },
        );
        return { status: "pending", challenge, code, destination, channel: normalizedChannel };
    });

    if (result.status !== "pending") return result;

    let delivery;
    try {
        if (result.channel === "Email") {
            delivery = await sendWhatsAppIdentityCode({
                to: result.destination,
                code: result.code,
                idempotencyKey: `wa-identity-${result.challenge.id}`,
            });
        } else {
            delivery = await sendSms({
                to: result.destination,
                body: `SaludVital: tu código de verificación es ${result.code}. Vence en 5 minutos. No lo compartas.`,
            });
        }
    } catch (error) {
        const status = error.deliveryOutcome === "unknown" ? "Unknown" : "Rejected";
        const invalidatedAt = status === "Rejected" ? new Date() : null;
        await result.challenge.update({ send_status: status, invalidated_at: invalidatedAt });
        return {
            status: status === "Unknown" ? "unknown" : "rejected",
            challengeId: result.challenge.id,
        };
    }

    await result.challenge.update({
        send_status: "Accepted",
        provider_message_id: delivery?.id || null,
    });
    return { status: "sent", challengeId: result.challenge.id };
}

export async function verifyWhatsAppIdentityCode({ patientId, challengeId, conversation, code }) {
    const now = new Date();
    const submittedCode = typeof code === "string" ? code.trim() : "";
    return database.transaction(async (transaction) => {
        const context = await lockVerificationContext({ patientId, conversation }, transaction);
        if (!context) return { status: "unavailable" };

        const challenge = await WhatsAppVerification.findOne({
            where: {
                id: challengeId,
                patient_id: context.patient.id,
                conversation_id: context.conversation.id,
                provider_account_id: context.conversation.provider_account_id,
                wa_contact_id: context.conversation.wa_contact_id,
                verified_at: null,
                invalidated_at: null,
                send_status: { [Op.in]: ["Accepted", "Unknown"] },
                expires_at: { [Op.gt]: now },
            },
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        if (!challenge) return { status: "expired" };
        if (challenge.attempt_count >= MAX_CODE_ATTEMPTS) {
            await challenge.update({ invalidated_at: now }, { transaction });
            return { status: "exhausted" };
        }

        const destination = getIdentityDestination(context.patient, challenge.channel);
        const validDestination =
            destination &&
            destinationHashMatches(challenge.channel, destination, challenge.destination_hash);
        if (!/^\d{6}$/.test(submittedCode) || !hashMatches(submittedCode, challenge.code_hash)) {
            const attemptCount = challenge.attempt_count + 1;
            await challenge.update(
                {
                    attempt_count: attemptCount,
                    ...(attemptCount >= MAX_CODE_ATTEMPTS ? { invalidated_at: now } : {}),
                },
                { transaction },
            );
            return {
                status: attemptCount >= MAX_CODE_ATTEMPTS ? "exhausted" : "invalid",
                attemptsUsed: attemptCount,
            };
        }
        if (!validDestination) {
            await challenge.update({ invalidated_at: now }, { transaction });
            return { status: "unavailable" };
        }

        await challenge.update({ verified_at: now, invalidated_at: now }, { transaction });
        return { status: "verified", patient: context.patient };
    });
}

export async function invalidateWhatsAppIdentityCode({ conversation, challengeId }) {
    if (!challengeId) return;
    const now = new Date();
    await WhatsAppVerification.update(
        { invalidated_at: now },
        {
            where: {
                id: challengeId,
                conversation_id: conversation.id,
                provider_account_id: conversation.provider_account_id,
                wa_contact_id: conversation.wa_contact_id,
                verified_at: null,
                invalidated_at: null,
            },
        },
    );
}
