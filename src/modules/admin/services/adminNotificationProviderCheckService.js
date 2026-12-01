import { randomUUID } from "node:crypto";
import {
    getTestRecipientAllowlist,
    isTestRecipientAllowed,
} from "../../patient/services/notificationTestRecipientPolicy.js";
import { sendResendTestEmail } from "../../patient/services/resendEmailService.js";
import {
    getInalambriaSmsJobStatus,
    sendSms,
    verifyInalambriaExpressAccess,
} from "../../patient/services/smsService.js";
import { verifyWhatsAppAccess } from "../../patient/services/whatsappService.js";

const SUPPORTED_CHANNELS = new Set(["whatsapp", "email", "sms"]);
const TEST_SMS_BODY = "SaludVital: prueba manual de conexi\u00f3n del canal SMS.";

function createCheckError(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function validateCheckRequest(input) {
    const channel = typeof input?.channel === "string" ? input.channel.trim() : "";
    const action = typeof input?.action === "string" ? input.action.trim() : "test-send";
    const recipient = typeof input?.recipient === "string" ? input.recipient.trim() : "";

    if (!SUPPORTED_CHANNELS.has(channel)) {
        throw createCheckError("Selecciona un canal de comunicaci\u00f3n v\u00e1lido.", 400);
    }

    if (channel === "whatsapp") return { channel, action: "verify" };
    if (channel === "sms" && action === "verify") return { channel, action };
    if (action !== "test-send") {
        throw createCheckError("La comprobaci\u00f3n solicitada no est\u00e1 disponible.", 400);
    }

    if (!recipient) {
        throw createCheckError("Escribe el destinatario autorizado para la prueba.", 400);
    }

    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        throw createCheckError("Escribe un correo electr\u00f3nico v\u00e1lido.", 400);
    }

    if (channel === "sms" && !/^\+57\d{10}$/.test(recipient)) {
        throw createCheckError(
            "Escribe un celular colombiano con el formato +57 y 10 d\u00edgitos.",
            400,
        );
    }

    return { channel, action, recipient };
}

function assertTestDestinationIsAllowed(recipient) {
    if (!isTestRecipientAllowed(recipient)) {
        throw createCheckError(
            "Este destinatario no est\u00e1 autorizado para pruebas. Revisa NOTIFICATION_TEST_RECIPIENTS en el servidor.",
            403,
        );
    }
}

function assertTestSendingIsAllowed() {
    if (process.env.NODE_ENV === "production") {
        throw createCheckError(
            "Los env\u00edos de prueba est\u00e1n desactivados en producci\u00f3n.",
            403,
        );
    }
}

async function checkWhatsAppAccess() {
    try {
        await verifyWhatsAppAccess();
        return {
            channel: "whatsapp",
            status: "verified",
            message:
                "Meta confirm\u00f3 el acceso al n\u00famero configurado. Esta consulta no envi\u00f3 mensajes ni verific\u00f3 el webhook.",
        };
    } catch (error) {
        if (error.statusCode) throw error;
        throw createCheckError(
            "No fue posible verificar el acceso a Meta WhatsApp Cloud API.",
            502,
        );
    }
}

async function sendEmailTest(recipient) {
    assertTestSendingIsAllowed();
    assertTestDestinationIsAllowed(recipient);

    try {
        await sendResendTestEmail({
            to: recipient,
            idempotencyKey: `admin-provider-check-${randomUUID()}`,
        });
        return {
            channel: "email",
            status: "accepted",
            message:
                "Resend acept\u00f3 el correo de prueba. Esto no confirma que haya llegado a la bandeja de entrada.",
        };
    } catch {
        throw createCheckError(
            "Resend no acept\u00f3 el correo de prueba. Revisa la clave, el remitente y el dominio configurado.",
            502,
        );
    }
}

async function sendSmsTest(recipient) {
    assertTestSendingIsAllowed();
    assertTestDestinationIsAllowed(recipient);

    try {
        const acceptedMessage = await sendSms({ to: recipient, body: TEST_SMS_BODY });
        let jobStatus = null;

        try {
            jobStatus = await getInalambriaSmsJobStatus(acceptedMessage.id);
        } catch {
            // Sending stays accepted even if the first status lookup is unavailable.
        }

        if (jobStatus?.deliveryStatus === "delivered") {
            return {
                channel: "sms",
                status: "delivered",
                message:
                    "Inalambria Express confirm\u00f3 la entrega del SMS de prueba. El estado no indica si la persona lo ley\u00f3.",
            };
        }

        if (jobStatus?.deliveryStatus === "failed") {
            return {
                channel: "sms",
                status: "failed",
                message: "Inalambria Express inform\u00f3 que no pudo entregar el SMS de prueba.",
            };
        }

        return {
            channel: "sms",
            status: "accepted",
            message:
                "Inalambria Express acept\u00f3 el SMS de prueba. El trabajo est\u00e1 en proceso o a\u00fan no hay confirmaci\u00f3n de entrega; esto no indica si la persona lo ley\u00f3.",
        };
    } catch {
        throw createCheckError(
            "Inalambria Express no acept\u00f3 el SMS de prueba. Revisa la clave API y el saldo de la cuenta.",
            502,
        );
    }
}

async function checkInalambriaExpressAccess() {
    try {
        await verifyInalambriaExpressAccess();
        return {
            channel: "sms",
            status: "verified",
            message:
                "Inalambria Express confirm\u00f3 el acceso de la cuenta. Esta consulta no envi\u00f3 un SMS.",
        };
    } catch {
        throw createCheckError(
            "No fue posible verificar el acceso a Inalambria Express. Revisa la clave API configurada en el servidor.",
            502,
        );
    }
}

export async function checkAdminNotificationProvider(input) {
    const { channel, action, recipient } = validateCheckRequest(input);

    if (channel === "whatsapp") return checkWhatsAppAccess();
    if (channel === "sms" && action === "verify") return checkInalambriaExpressAccess();
    if (channel === "email") return sendEmailTest(recipient);
    return sendSmsTest(recipient);
}

export function getNotificationProviderCheckAvailability(environment = process.env) {
    const apiKey = environment.INALAMBRIA_API_KEY?.trim();
    const apiKeyConfigured = Boolean(
        apiKey && !/^(your_|replace_with|change_me|changeme|placeholder\b)/i.test(apiKey),
    );

    return {
        testRecipientsConfigured: getTestRecipientAllowlist(environment).size > 0,
        testSendingAllowed: environment.NODE_ENV !== "production",
        smsAccessCheckAvailable: apiKeyConfigured,
    };
}
