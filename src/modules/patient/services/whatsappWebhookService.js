import { createHmac, timingSafeEqual } from "node:crypto";
import { Op } from "sequelize";
import database from "../../../../config/database.js";
import {
    Patient,
    User,
    WhatsAppVerification,
    WhatsAppChatbotRuntimeSetting,
    ChatbotFlowVersion,
} from "../../../models/associations.js";
import WhatsAppConversation from "../../../models/WhatsAppConversation.js";
import WhatsAppMessage from "../../../models/WhatsAppMessage.js";
import {
    bookAppointment,
    cancelPatientAppointment,
    getAvailableDoctors,
    getAvailableSpecialties,
    getAvailableAppointmentDates,
    getAvailableTimeSlots,
    getPatientAppointmentsForWhatsApp,
    getReschedulableAppointments,
    getUpcomingConfirmedAppointmentsForWhatsApp,
    reschedulePatientAppointment,
} from "./appointmentService.js";
import {
    invalidateWhatsAppIdentityCode,
    issueWhatsAppIdentityCode,
    verifyWhatsAppIdentityCode,
} from "./whatsappIdentityVerificationService.js";
import { MAX_WHATSAPP_TEXT_LENGTH, sendWhatsAppReply } from "./whatsappService.js";
import { processMetaDeliveryStatus } from "./whatsappDeliveryStatusService.js";
import { AppointmentError } from "../errors/appointmentError.js";
import { isWhatsAppChatbotEnabled } from "../../../shared/utils/whatsappChatbotSettings.js";

const META_PROVIDER = "Meta WhatsApp Cloud API";
const DEFAULT_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 30;
const VERIFIED_SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_IDENTITY_DOCUMENT_ATTEMPTS = 3;
const MAX_IDENTITY_CHANNEL_ATTEMPTS = 3;
const MAX_WHATSAPP_LIST_ROWS = 10;
const INTENT_BY_FLOW_STEP = {
    booking: "book",
    appointments: "consult",
    reschedule: "reschedule",
    cancel: "cancel",
};

function formatUpcomingAppointmentSummary(item) {
    const date = new Intl.DateTimeFormat("es-CO", {
        dateStyle: "medium",
        timeZone: "America/Bogota",
    }).format(new Date(item.start_at));
    const time = new Intl.DateTimeFormat("es-CO", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Bogota",
    }).format(new Date(item.start_at));

    return `• ${date}, ${time} — ${item.specialty.name} — Estado: Confirmada`;
}

function splitAppointmentSummaryMessages(appointments) {
    const firstHeading = "Estas son tus próximas citas confirmadas:";
    const continuationHeading = "Continuación de tus próximas citas confirmadas:";
    const messages = [];
    let heading = firstHeading;
    let currentMessage = heading;

    for (const appointment of appointments) {
        const line = formatUpcomingAppointmentSummary(appointment);
        const nextMessage = `${currentMessage}\n${line}`;

        if (nextMessage.length <= MAX_WHATSAPP_TEXT_LENGTH) {
            currentMessage = nextMessage;
            continue;
        }

        messages.push(currentMessage);
        heading = continuationHeading;
        currentMessage = `${heading}\n${line}`;
    }

    if (currentMessage.length > heading.length) messages.push(currentMessage);
    return messages;
}

export function getSafeAppointmentErrorMessage(error, fallbackMessage) {
    if (error instanceof AppointmentError && error.statusCode >= 400 && error.statusCode < 500) {
        return error.message;
    }

    return fallbackMessage;
}

function getPhoneNumberId() {
    return process.env.META_WHATSAPP_PHONE_NUMBER_ID?.trim() || "";
}

function getAccountId() {
    return getPhoneNumberId();
}

function retentionDays() {
    const configured = Number(
        process.env.WHATSAPP_MESSAGE_RETENTION_DAYS || DEFAULT_RETENTION_DAYS,
    );
    if (!Number.isInteger(configured) || configured < 1 || configured > MAX_RETENTION_DAYS) {
        return DEFAULT_RETENTION_DAYS;
    }
    return configured;
}

export function messageExpiryDate(referenceDate = new Date()) {
    return new Date(referenceDate.getTime() + retentionDays() * 24 * 60 * 60 * 1000);
}

function hasActiveIdentitySession(conversation, referenceDate = new Date()) {
    return Boolean(
        conversation.patient_id &&
        conversation.identity_verified_until &&
        new Date(conversation.identity_verified_until) > referenceDate,
    );
}

function configuredString(name) {
    return process.env[name]?.trim() || "";
}

function parseInboundMessage(message) {
    if (!message || typeof message.id !== "string" || typeof message.from !== "string") {
        return null;
    }
    const interactiveId =
        message.interactive?.list_reply?.id || message.interactive?.button_reply?.id || "";
    const text = message.text?.body || interactiveId || "";
    return {
        providerMessageId: message.id,
        contactId: message.from.replace(/\D/g, "").slice(0, 32),
        type: typeof message.type === "string" ? message.type.slice(0, 40) : "unknown",
        text: typeof text === "string" ? text.trim().slice(0, 4000) : "",
        receivedAt: message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date(),
    };
}

function safeText(value) {
    return String(value ?? "")
        .replace(/[\r\n\t]+/g, " ")
        .trim()
        .slice(0, 200);
}

function createChoiceList(labels, values, page = 0, pageSize) {
    const choicePageSize =
        pageSize ||
        (labels.length > MAX_WHATSAPP_LIST_ROWS
            ? MAX_WHATSAPP_LIST_ROWS - 1
            : MAX_WHATSAPP_LIST_ROWS);
    const start = page * choicePageSize;
    const options = labels.slice(start, start + choicePageSize).map((title, index) => ({
        id: `choice:${start + index + 1}`,
        title: safeText(title).slice(0, 24) || `Opción ${start + index + 1}`,
    }));
    const hasNextPage = start + choicePageSize < labels.length;
    if (hasNextPage) options.push({ id: "choice:next", title: "Ver más opciones" });
    return {
        options,
        choices: values,
        page,
        pageSize: choicePageSize,
        hasNextPage,
        labels,
    };
}

function parseChoice(text, state) {
    const choices = state.choices || [];
    const pageSize =
        Number.isInteger(state.pageSize) && state.pageSize > 0 ? state.pageSize : choices.length;
    const page = Number.isInteger(state.page) && state.page >= 0 ? state.page : 0;
    const pageStart = page * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, choices.length);
    if (pageStart >= pageEnd) return null;

    const match = /^(?:choice:)?(\d+)$/.exec(text.trim());
    if (match) {
        const choiceIndex = Number(match[1]) - 1;
        return choiceIndex >= pageStart && choiceIndex < pageEnd ? choices[choiceIndex] : null;
    }
    const normalizedText = text.trim().toLocaleLowerCase("es-CO");
    const matchingIndexes = (state.labels || []).flatMap((label, index) =>
        index >= pageStart &&
        index < pageEnd &&
        String(label).trim().toLocaleLowerCase("es-CO") === normalizedText
            ? [index]
            : [],
    );
    return matchingIndexes.length === 1 ? choices[matchingIndexes[0]] : null;
}

async function sendResponse(conversation, contactId, text, options = []) {
    const visibleChoices = options.filter((option) => option.id !== "choice:next");
    const hasNextPage = visibleChoices.length !== options.length;
    const payloadText = visibleChoices.length
        ? `${text}\n\n${visibleChoices
              .map((option, index) => {
                  const optionNumber = option.id.match(/^(?:choice|menu):(\d+)$/)?.[1];
                  return `${optionNumber || index + 1}. ${option.title}`;
              })
              .join("\n")}\n\nTambién puedes responder con el número de la opción.${
              hasNextPage ? '\nEscribe "ver más opciones" para continuar.' : ""
          }`
        : text;
    const result = await sendWhatsAppReply({ to: `+${contactId}`, text: payloadText, options });
    const now = new Date();
    await WhatsAppMessage.create({
        conversation_id: conversation.id,
        provider_message_id: result.id,
        direction: "Outbound",
        message_type: options.length ? "interactive" : "text",
        content: payloadText,
        processing_status: "Processed",
        delivery_status: result.status,
        received_at: null,
        processed_at: now,
        content_expires_at: messageExpiryDate(now),
        created_at: now,
        provider_name: META_PROVIDER,
        provider_account_id: getAccountId(),
    });
    await conversation.update({ last_activity_at: now });
}

async function loadPublishedFlowMenu() {
    const runtimeSettings = await WhatsAppChatbotRuntimeSetting.findByPk(1, {
        include: [
            {
                model: ChatbotFlowVersion,
                as: "activeFlowVersion",
                attributes: ["id", "status", "definition"],
            },
        ],
    });
    const version = runtimeSettings?.activeFlowVersion;
    if (!version || version.status !== "Published") return null;
    const steps = version.definition?.steps;
    if (!Array.isArray(steps)) return null;
    const menuStep = steps.find((step) => step.id === "menu" && step.type === "question");
    if (!menuStep || !Array.isArray(menuStep.options)) return null;
    return { version, menuStep };
}

async function showMainMenu(conversation, contactId, greeting = "") {
    const activeFlow = await loadPublishedFlowMenu();
    if (!activeFlow) {
        await sendResponse(
            conversation,
            contactId,
            "El asistente no tiene un flujo publicado disponible. Inténtalo más tarde.",
        );
        return;
    }
    const menuOptions = activeFlow.menuStep.options.slice(0, 10);
    await conversation.update({
        chatbot_flow_version_id: activeFlow.version.id,
        chatbot_state: { step: "menu", menuOptions },
    });
    await sendResponse(
        conversation,
        contactId,
        `${greeting ? `${greeting}\n\n` : ""}${activeFlow.menuStep.text}\n\nEscribe *menu* para volver en cualquier momento.`,
        menuOptions.map((option, index) => ({ id: `menu:${index + 1}`, title: option.label })),
    );
}

async function findPatientForVerification(documentNumber) {
    const normalized = String(documentNumber || "").replace(/\D/g, "");
    if (normalized.length < 5 || normalized.length > 15) return null;
    const matches = await Patient.findAll({
        where: { document_number: normalized },
        include: [
            {
                model: User,
                as: "user",
                required: true,
                where: { is_active: true },
                attributes: ["id", "email", "email_verified_at"],
            },
        ],
        limit: 2,
    });
    if (matches.length !== 1) return null;
    return matches[0];
}

const IDENTITY_CHANNEL_OPTIONS = [
    { id: "identity_channel:sms", title: "SMS (Recomendado)" },
    { id: "identity_channel:email", title: "Correo electrónico" },
];
const IDENTITY_CODE_PROMPT =
    "Si podemos validar los datos y el canal, te llegará un código de 6 dígitos. Escríbelo aquí cuando llegue; vence en 5 minutos. Si no lo recibes, vuelve a ingresar tu documento o escribe *menu* para volver.";

function parseIdentityChannel(text) {
    const normalizedText = text
        .trim()
        .toLocaleLowerCase("es-CO")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
    const interactiveChoice = /^identity_channel:(email|sms)$/.exec(normalizedText)?.[1];
    if (interactiveChoice) return interactiveChoice;

    const number = Number(normalizedText);
    if (/^\d+$/.test(normalizedText) && number === 1) return "sms";
    if (/^\d+$/.test(normalizedText) && number === 2) return "email";
    if (["correo", "correo electronico", "email", "e-mail"].includes(normalizedText)) {
        return "email";
    }
    if (["sms", "sms (recomendado)", "mensaje de texto"].includes(normalizedText)) {
        return "sms";
    }
    return null;
}

async function showIdentityChannelSelection(
    conversation,
    contactId,
    intent,
    patient,
    identityDocumentAttempts = 0,
    identityChannelAttempts = 0,
) {
    await conversation.update({
        chatbot_state: {
            step: "identity_channel",
            intent,
            verificationPatientId: patient?.id || null,
            identityDocumentAttempts,
            identityChannelAttempts,
        },
    });
    await sendResponse(
        conversation,
        contactId,
        "Elige dónde prefieres recibir el código de verificación:",
        IDENTITY_CHANNEL_OPTIONS,
    );
}

async function returnToMainMenu(conversation, contactId, greeting, invalidateChallenge = false) {
    const state = conversation.chatbot_state || {};
    if (invalidateChallenge && state.challengeId) {
        await invalidateWhatsAppIdentityCode({
            conversation,
            challengeId: state.challengeId,
        });
    }
    await conversation.update({
        patient_id: null,
        identity_verified_until: null,
        identity_code_sent_at: null,
        chatbot_state: null,
    });
    return showMainMenu(conversation, contactId, greeting);
}

async function invalidatePendingIdentityCode(conversation) {
    const challengeId = conversation.chatbot_state?.challengeId;
    if (!challengeId) return;
    await invalidateWhatsAppIdentityCode({ conversation, challengeId });
}

async function requireVerifiedPatient(conversation, contactId, intent) {
    if (
        conversation.patient_id &&
        conversation.identity_verified_until &&
        new Date(conversation.identity_verified_until) > new Date()
    ) {
        return continueIntent(conversation, contactId, intent);
    }
    await conversation.update({
        chatbot_state: { step: "identity_document", intent, identityDocumentAttempts: 0 },
        identity_verified_until: null,
    });
    await sendResponse(
        conversation,
        contactId,
        "Para proteger tu información, escribe tu número de documento. Después podrás elegir si recibes el código por correo o SMS.",
    );
}

async function showPagedChoices(conversation, contactId, text, labels, values, step, state = {}) {
    if (!values.length) {
        await showMainMenu(
            conversation,
            contactId,
            "No encontramos opciones disponibles en este momento.",
        );
        return;
    }
    const list = createChoiceList(labels, values);
    await conversation.update({
        chatbot_state: {
            ...state,
            step,
            choices: list.choices,
            labels: list.labels,
            page: list.page,
            pageSize: list.pageSize,
        },
    });
    await sendResponse(conversation, contactId, text, list.options);
}

function isNextChoicePageRequest(text) {
    return ["choice:next", "ver más opciones", "mas opciones", "más opciones"].includes(
        text.trim().toLocaleLowerCase("es-CO"),
    );
}

function hasNextChoicePage(state) {
    return (
        Number.isInteger(state.page) &&
        Number.isInteger(state.pageSize) &&
        state.page >= 0 &&
        state.pageSize > 0 &&
        Array.isArray(state.choices) &&
        state.choices.length > (state.page + 1) * state.pageSize
    );
}

async function showNextChoicePage(conversation, contactId, state) {
    const nextPage = state.page + 1;
    const list = createChoiceList(state.labels || [], state.choices, nextPage, state.pageSize);
    await conversation.update({ chatbot_state: { ...state, page: list.page } });
    await sendResponse(conversation, contactId, "Selecciona una opción:", list.options);
}

function getCurrentBogotaDate() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Bogota",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function addCalendarDays(date, dayCount) {
    const [year, month, day] = date.split("-").map(Number);
    const localDate = new Date(Date.UTC(year, month - 1, day + dayCount));
    return [
        localDate.getUTCFullYear(),
        String(localDate.getUTCMonth() + 1).padStart(2, "0"),
        String(localDate.getUTCDate()).padStart(2, "0"),
    ].join("-");
}

function formatAppointmentDateChoice(date) {
    const localNoon = new Date(`${date}T12:00:00-05:00`);
    return new Intl.DateTimeFormat("es-CO", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "America/Bogota",
    }).format(localNoon);
}

async function showAvailableDateChoices(
    conversation,
    contactId,
    userId,
    doctorId,
    purpose,
    state,
    {
        startDate = getCurrentBogotaDate(),
        message,
        excludeAppointmentId = state.appointmentId,
    } = {},
) {
    const dayCount = 15;
    const availableDates = await getAvailableAppointmentDates(doctorId, userId, {
        purpose,
        startDate,
        dayCount,
        excludeAppointmentId,
    });
    const choices = availableDates.map(({ date }) => date);
    const labels = availableDates.map(({ date }) => formatAppointmentDateChoice(date));

    // Keep the date list reachable beyond the first bounded two-week window.
    choices.push({ showMoreDates: true });
    labels.push("Ver más fechas");

    return showPagedChoices(
        conversation,
        contactId,
        message ||
            (availableDates.length
                ? "Selecciona una fecha con horarios disponibles. Puedes consultar los siguientes 15 días si lo necesitas:"
                : "No encontramos horarios disponibles en este período. Puedes revisar los siguientes 15 días:"),
        labels,
        choices,
        purpose === "reschedule" ? "reschedule_date" : "booking_date",
        {
            ...state,
            doctorId,
            dateWindowStart: startDate,
            dateWindowDays: dayCount,
        },
    );
}

async function continueIntent(conversation, contactId, intent) {
    const patient = await Patient.findByPk(conversation.patient_id, {
        include: [
            {
                model: User,
                as: "user",
                required: true,
                where: { is_active: true, email_verified_at: { [Op.ne]: null } },
                attributes: ["id"],
            },
        ],
    });
    if (!patient?.user?.id) {
        await showMainMenu(
            conversation,
            contactId,
            "No pudimos validar tu cuenta. Inicia de nuevo.",
        );
        return;
    }
    const userId = patient.user.id;

    if (intent === "book") {
        const specialties = await getAvailableSpecialties();
        const items = specialties.map((item) => ({ id: Number(item.id), name: item.name }));
        return showPagedChoices(
            conversation,
            contactId,
            "Selecciona una especialidad disponible:",
            items.map((item) => item.name),
            items,
            "booking_specialty",
            { intent },
        );
    }
    if (intent === "consult") {
        const appointments = await getUpcomingConfirmedAppointmentsForWhatsApp(userId);
        if (!appointments.length) {
            return showMainMenu(conversation, contactId, "No tienes próximas citas confirmadas.");
        }
        const summaryMessages = splitAppointmentSummaryMessages(appointments);
        for (const message of summaryMessages) {
            await sendResponse(conversation, contactId, message);
        }
        await showMainMenu(conversation, contactId);
        return;
    }
    if (intent === "reschedule") {
        const appointments = await getReschedulableAppointments(userId);
        const items = appointments.map((item) => ({
            id: Number(item.id),
            doctorId: Number(item.doctor_id),
            specialtyId: Number(item.specialty_id),
            label: `${item.specialty.name} — ${new Intl.DateTimeFormat("es-CO", {
                dateStyle: "medium",
                timeZone: "America/Bogota",
            }).format(new Date(item.start_at))}`,
        }));
        return showPagedChoices(
            conversation,
            contactId,
            "Selecciona la cita que deseas reprogramar:",
            items.map((item) => item.label),
            items,
            "reschedule_appointment",
            { intent },
        );
    }
    if (intent === "cancel") {
        const appointments = await getPatientAppointmentsForWhatsApp(userId);
        const confirmed = appointments.filter((item) => item.status.name === "Confirmed");
        const items = confirmed.map((item) => ({
            id: Number(item.id),
            label: `${item.specialty.name} — ${new Intl.DateTimeFormat("es-CO", {
                dateStyle: "medium",
                timeZone: "America/Bogota",
            }).format(new Date(item.start_at))}`,
        }));
        return showPagedChoices(
            conversation,
            contactId,
            "Selecciona la cita confirmada que deseas cancelar:",
            items.map((item) => item.label),
            items,
            "cancel_appointment",
            { intent },
        );
    }
    return showMainMenu(conversation, contactId);
}

async function handleSelection(conversation, contactId, text, userId, state) {
    if (text.toLowerCase() === "menu" || text.toLowerCase() === "menú" || text === "0") {
        await invalidatePendingIdentityCode(conversation);
        await conversation.update({ chatbot_state: null });
        return showMainMenu(conversation, contactId);
    }
    if (state.step === "menu") {
        const menuValue = text.match(/^menu:(\d+)$/)?.[1] || text.trim();
        const selectedIndex = Number(menuValue) - 1;
        const menuOption =
            state.menuOptions?.[selectedIndex] ||
            state.menuOptions?.find(
                (option) =>
                    option.label.toLocaleLowerCase("es-CO") ===
                    text.trim().toLocaleLowerCase("es-CO"),
            );
        const intent = INTENT_BY_FLOW_STEP[menuOption?.nextStepId];
        if (!intent) return showMainMenu(conversation, contactId, "No reconocí esa opción.");
        return requireVerifiedPatient(conversation, contactId, intent);
    }

    if (state.step === "identity_document") {
        const patient = await findPatientForVerification(text);
        const previousAttempts = Number.isInteger(state.identityDocumentAttempts)
            ? state.identityDocumentAttempts
            : 0;
        const attempts = patient ? 0 : previousAttempts + 1;
        if (!patient && attempts >= MAX_IDENTITY_DOCUMENT_ATTEMPTS) {
            return returnToMainMenu(
                conversation,
                contactId,
                "No pudimos validar la cuenta después de 3 intentos. Volvamos al menú principal.",
            );
        }
        return showIdentityChannelSelection(
            conversation,
            contactId,
            state.intent,
            patient,
            attempts,
            state.identityChannelAttempts || 0,
        );
    }

    if (state.step === "identity_channel") {
        const channelKey = parseIdentityChannel(text);
        if (!channelKey) {
            const patient = await findPatientForVerification(text);
            const previousAttempts = Number.isInteger(state.identityDocumentAttempts)
                ? state.identityDocumentAttempts
                : 0;
            const attempts = patient ? 0 : previousAttempts + 1;
            if (!patient && attempts >= MAX_IDENTITY_DOCUMENT_ATTEMPTS) {
                return returnToMainMenu(
                    conversation,
                    contactId,
                    "No pudimos validar la cuenta después de 3 intentos. Volvamos al menú principal.",
                );
            }
            return showIdentityChannelSelection(
                conversation,
                contactId,
                state.intent,
                patient,
                attempts,
                state.identityChannelAttempts || 0,
            );
        }

        let request = { status: "unavailable" };
        try {
            request = await issueWhatsAppIdentityCode({
                patientId: state.verificationPatientId,
                conversation,
                channel: channelKey,
            });
        } catch {
            // Keep the public reply identical to avoid revealing account or channel eligibility.
        }

        const challengeAvailable =
            request.challengeId && ["sent", "unknown"].includes(request.status);
        const channelAttempts = challengeAvailable
            ? state.identityChannelAttempts || 0
            : (state.identityChannelAttempts || 0) + 1;
        if (!challengeAvailable && channelAttempts >= MAX_IDENTITY_CHANNEL_ATTEMPTS) {
            return returnToMainMenu(
                conversation,
                contactId,
                "No pudimos completar la verificación después de 3 intentos. Volvamos al menú principal.",
            );
        }

        await conversation.update({
            chatbot_state: {
                step: challengeAvailable ? "identity_code" : "identity_channel",
                intent: state.intent,
                verificationPatientId: state.verificationPatientId || null,
                ...(challengeAvailable ? { challengeId: request.challengeId } : {}),
                identityDocumentAttempts: state.identityDocumentAttempts || 0,
                identityChannelAttempts: channelAttempts,
            },
            identity_code_sent_at: new Date(),
        });
        await sendResponse(conversation, contactId, IDENTITY_CODE_PROMPT, IDENTITY_CHANNEL_OPTIONS);
        return;
    }

    if (state.step === "identity_code") {
        const requestedChannel = parseIdentityChannel(text);
        if (requestedChannel) {
            let replacement = { status: "unavailable" };
            try {
                replacement = await issueWhatsAppIdentityCode({
                    patientId: state.verificationPatientId,
                    conversation,
                    channel: requestedChannel,
                });
            } catch {
                // Keep the existing challenge and response when delivery is not confirmed.
            }
            if (replacement.challengeId && ["sent", "unknown"].includes(replacement.status)) {
                await conversation.update({
                    chatbot_state: { ...state, challengeId: replacement.challengeId },
                });
            }
            await sendResponse(
                conversation,
                contactId,
                IDENTITY_CODE_PROMPT,
                IDENTITY_CHANNEL_OPTIONS,
            );
            return;
        }

        const verification = state.challengeId
            ? await verifyWhatsAppIdentityCode({
                  patientId: state.verificationPatientId,
                  challengeId: state.challengeId,
                  conversation,
                  code: text.trim(),
              })
            : { status: "unavailable" };
        if (verification.status === "invalid") {
            await sendResponse(
                conversation,
                contactId,
                `El código no es válido. Inténtalo de nuevo. Intento ${verification.attemptsUsed} de ${MAX_CODE_ATTEMPTS}.`,
            );
            return;
        }
        if (verification.status !== "verified") {
            const greeting =
                verification.status === "expired"
                    ? "El código venció o ya no está disponible. Volvamos al menú principal."
                    : verification.status === "exhausted"
                      ? "No pudimos validar la cuenta después de 5 intentos. Volvamos al menú principal."
                      : "No pudimos validar la cuenta. Volvamos al menú principal.";
            return returnToMainMenu(conversation, contactId, greeting, true);
        }
        await conversation.update({
            patient_id: verification.patient.id,
            identity_verified_until: new Date(Date.now() + VERIFIED_SESSION_TTL_MS),
            chatbot_state: { step: "menu", intent: state.intent },
        });
        return continueIntent(conversation, contactId, state.intent);
    }

    const choice = parseChoice(text.replace(/^choice:/, "choice:"), state);
    if (isNextChoicePageRequest(text) && hasNextChoicePage(state)) {
        await showNextChoicePage(conversation, contactId, state);
        return;
    }

    if (state.step === "booking_specialty") {
        if (!choice)
            return sendResponse(
                conversation,
                contactId,
                "Responde con el número de una especialidad disponible.",
            );
        const doctors = await getAvailableDoctors(choice.id);
        const items = doctors.map((doctor) => ({
            id: Number(doctor.id),
            name: doctor.display_name || "Médico",
        }));
        return showPagedChoices(
            conversation,
            contactId,
            "Selecciona un médico:",
            items.map((item) => item.name),
            items,
            "booking_doctor",
            { intent: "book", specialtyId: choice.id },
        );
    }
    if (state.step === "booking_doctor") {
        if (!choice)
            return sendResponse(
                conversation,
                contactId,
                "Responde con el número de un médico disponible.",
            );
        return showAvailableDateChoices(conversation, contactId, userId, choice.id, "booking", {
            intent: "book",
            specialtyId: state.specialtyId,
        });
    }
    if (state.step === "booking_date" || state.step === "reschedule_date") {
        if (choice?.showMoreDates) {
            const nextStartDate = addCalendarDays(
                state.dateWindowStart || getCurrentBogotaDate(),
                state.dateWindowDays || 15,
            );
            return showAvailableDateChoices(
                conversation,
                contactId,
                userId,
                state.doctorId,
                state.step === "reschedule_date" ? "reschedule" : "booking",
                state,
                {
                    startDate: nextStartDate,
                    excludeAppointmentId: state.appointmentId,
                },
            );
        }
        if (typeof choice !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(choice))
            return sendResponse(
                conversation,
                contactId,
                "Elige una de las fechas disponibles que aparecen en la lista. Escribe *menu* para volver.",
            );

        const doctorId = state.doctorId;
        const purpose = state.step === "reschedule_date" ? "reschedule" : "booking";
        const slots = await getAvailableTimeSlots(doctorId, choice, userId, { purpose });
        if (!slots.length)
            return showAvailableDateChoices(
                conversation,
                contactId,
                userId,
                doctorId,
                purpose,
                state,
                {
                    startDate: state.dateWindowStart || getCurrentBogotaDate(),
                    message:
                        "Ese día acaba de ocuparse. Elige otra fecha disponible o consulta los siguientes 15 días:",
                    excludeAppointmentId: state.appointmentId,
                },
            );

        const labels = slots.map((time) => time.slice(0, 5));
        return showPagedChoices(
            conversation,
            contactId,
            "Selecciona un horario disponible:",
            labels,
            labels,
            state.step === "booking_date" ? "booking_time" : "reschedule_time",
            { ...state, date: choice },
        );
    }
    if (state.step === "booking_time") {
        if (!choice || !state.date)
            return sendResponse(
                conversation,
                contactId,
                "Selecciona uno de los horarios disponibles.",
            );
        await conversation.update({
            chatbot_state: { ...state, step: "confirm_booking", pendingTime: choice },
        });
        return sendResponse(
            conversation,
            contactId,
            `¿Confirmas la cita para el ${state.date} a las ${String(choice).slice(0, 5)}?`,
            [
                { id: "confirm:yes", title: "Sí, reservar" },
                { id: "confirm:no", title: "No, volver" },
            ],
        );
    }
    if (state.step === "confirm_booking") {
        if (!/^(?:confirm:yes|sí|si|1)$/i.test(text.trim()))
            return showMainMenu(conversation, contactId, "No reservamos la cita.");
        try {
            if (!hasActiveIdentitySession(conversation))
                return requireVerifiedPatient(conversation, contactId, "book");
            const appointment = await bookAppointment({
                userId,
                actorUserId: userId,
                actorSnapshot: `WhatsApp patient ${conversation.patient_id}`,
                source: "WhatsApp",
                specialtyId: state.specialtyId,
                doctorId: state.doctorId,
                date: state.date,
                time: String(state.pendingTime),
            });
            await showMainMenu(
                conversation,
                contactId,
                `Tu cita quedó reservada para el ${new Intl.DateTimeFormat("es-CO", { dateStyle: "long", timeZone: "America/Bogota" }).format(new Date(appointment.start_at))} a las ${String(state.pendingTime).slice(0, 5)}.`,
            );
        } catch (error) {
            await showMainMenu(
                conversation,
                contactId,
                getSafeAppointmentErrorMessage(error, "No pudimos reservar la cita."),
            );
        }
        return;
    }
    if (state.step === "reschedule_appointment") {
        if (!choice)
            return sendResponse(conversation, contactId, "Selecciona una cita de la lista.");
        return showAvailableDateChoices(
            conversation,
            contactId,
            userId,
            choice.doctorId,
            "reschedule",
            {
                intent: "reschedule",
                appointmentId: choice.id,
                specialtyId: choice.specialtyId,
            },
        );
    }
    if (state.step === "reschedule_time") {
        if (!choice || !state.date)
            return sendResponse(
                conversation,
                contactId,
                "Selecciona uno de los horarios disponibles.",
            );
        await conversation.update({
            chatbot_state: { ...state, step: "confirm_reschedule", pendingTime: choice },
        });
        return sendResponse(
            conversation,
            contactId,
            `¿Confirmas reprogramar la cita para el ${state.date} a las ${String(choice).slice(0, 5)}?`,
            [
                { id: "confirm:yes", title: "Sí, reprogramar" },
                { id: "confirm:no", title: "No, volver" },
            ],
        );
    }
    if (state.step === "confirm_reschedule") {
        if (!/^(?:confirm:yes|sí|si|1)$/i.test(text.trim()))
            return showMainMenu(conversation, contactId, "La cita no se modificó.");
        try {
            if (!hasActiveIdentitySession(conversation))
                return requireVerifiedPatient(conversation, contactId, "reschedule");
            const appointment = await reschedulePatientAppointment({
                userId,
                actorUserId: userId,
                actorSnapshot: `WhatsApp patient ${conversation.patient_id}`,
                appointmentId: state.appointmentId,
                doctorId: state.doctorId,
                specialtyId: state.specialtyId,
                date: state.date,
                time: String(state.pendingTime),
            });
            await showMainMenu(
                conversation,
                contactId,
                `Tu cita se reprogramó para el ${new Intl.DateTimeFormat("es-CO", { dateStyle: "long", timeZone: "America/Bogota" }).format(new Date(appointment.start_at))} a las ${String(state.pendingTime).slice(0, 5)}.`,
            );
        } catch (error) {
            await showMainMenu(
                conversation,
                contactId,
                getSafeAppointmentErrorMessage(error, "No pudimos reprogramar la cita."),
            );
        }
        return;
    }
    if (state.step === "cancel_appointment") {
        if (!choice)
            return sendResponse(
                conversation,
                contactId,
                "Selecciona una cita confirmada de la lista.",
            );
        await conversation.update({
            chatbot_state: { ...state, step: "confirm_cancel", pendingAppointmentId: choice.id },
        });
        return sendResponse(
            conversation,
            contactId,
            "¿Confirmas que deseas cancelar esta cita? La regla de 24 horas seguirá aplicando.",
            [
                { id: "confirm:yes", title: "Sí, cancelar" },
                { id: "confirm:no", title: "No, volver" },
            ],
        );
    }
    if (state.step === "confirm_cancel") {
        if (!/^(?:confirm:yes|sí|si|1)$/i.test(text.trim()))
            return showMainMenu(conversation, contactId, "La cita no se canceló.");
        try {
            if (!hasActiveIdentitySession(conversation))
                return requireVerifiedPatient(conversation, contactId, "cancel");
            await cancelPatientAppointment({ userId, appointmentId: state.pendingAppointmentId });
            await showMainMenu(
                conversation,
                contactId,
                "Tu solicitud de cancelación se procesó correctamente.",
            );
        } catch (error) {
            await showMainMenu(
                conversation,
                contactId,
                getSafeAppointmentErrorMessage(error, "No pudimos cancelar la cita."),
            );
        }
        return;
    }
    if (["confirm_booking", "confirm_reschedule", "confirm_cancel"].includes(state.step))
        return sendResponse(conversation, contactId, "Elige Sí o No para continuar.");
    return showMainMenu(conversation, contactId, "No reconocí esa respuesta.");
}

async function processInboundMessage(message, accountId) {
    const parsed = parseInboundMessage(message);
    if (!parsed || !parsed.contactId) return;
    const now = new Date();
    let conversation = await WhatsAppConversation.findOne({
        where: {
            provider_name: META_PROVIDER,
            provider_account_id: accountId,
            wa_contact_id: parsed.contactId,
        },
    });
    if (!conversation) {
        try {
            conversation = await WhatsAppConversation.create({
                patient_id: null,
                provider_name: META_PROVIDER,
                provider_account_id: accountId,
                provider_conversation_id: null,
                wa_contact_id: parsed.contactId,
                chatbot_state: null,
                identity_verified_until: null,
                chatbot_flow_version_id: null,
                status: "Active",
                started_at: now,
                last_activity_at: now,
            });
        } catch (error) {
            if (error.name !== "SequelizeUniqueConstraintError") throw error;
            conversation = await WhatsAppConversation.findOne({
                where: {
                    provider_name: META_PROVIDER,
                    provider_account_id: accountId,
                    wa_contact_id: parsed.contactId,
                },
            });
            if (!conversation) throw error;
        }
    } else if (conversation.status !== "Active" && conversation.status !== "Blocked") {
        await conversation.update({
            patient_id: null,
            chatbot_state: null,
            identity_verified_until: null,
            status: "Active",
            ended_at: null,
        });
    }

    try {
        const isIdentityInput = ["identity_document", "identity_code"].includes(
            conversation.chatbot_state?.step,
        );
        const numericInput = (parsed.text || "").replace(/\D/g, "");
        const redactedContent =
            isIdentityInput || (numericInput.length >= 5 && numericInput.length <= 15)
                ? "[Dato de verificación omitido]"
                : parsed.text || null;
        await WhatsAppMessage.create({
            conversation_id: conversation.id,
            provider_message_id: parsed.providerMessageId,
            direction: "Inbound",
            message_type: parsed.type,
            content: redactedContent,
            processing_status: "Processing",
            delivery_status: null,
            received_at: parsed.receivedAt,
            processed_at: null,
            content_expires_at: messageExpiryDate(now),
            created_at: now,
            provider_name: META_PROVIDER,
            provider_account_id: accountId,
        });
    } catch (error) {
        if (error.name === "SequelizeUniqueConstraintError") return;
        throw error;
    }

    if (conversation.status === "Blocked") {
        await WhatsAppMessage.update(
            { processing_status: "Processed", processed_at: new Date() },
            {
                where: {
                    provider_message_id: parsed.providerMessageId,
                    provider_account_id: accountId,
                },
            },
        );
        return;
    }

    await conversation.update({ last_activity_at: now });
    const runtimeSettings = await WhatsAppChatbotRuntimeSetting.findByPk(1, {
        include: [
            { model: ChatbotFlowVersion, as: "activeFlowVersion", attributes: ["id", "status"] },
        ],
    });
    const activeFlow = runtimeSettings?.activeFlowVersion;
    if (!activeFlow || activeFlow.status !== "Published" || !isWhatsAppChatbotEnabled()) {
        await WhatsAppMessage.update(
            { processing_status: "Processed", processed_at: new Date() },
            {
                where: {
                    provider_message_id: parsed.providerMessageId,
                    provider_account_id: accountId,
                },
            },
        );
        return;
    }

    if (conversation.chatbot_flow_version_id !== activeFlow.id) {
        await conversation.update({ chatbot_flow_version_id: activeFlow.id });
    }

    try {
        const text = parsed.text;
        const state = conversation.chatbot_state;
        const patient = conversation.patient_id
            ? await Patient.findByPk(conversation.patient_id, {
                  include: [
                      {
                          model: User,
                          as: "user",
                          required: true,
                          where: { is_active: true },
                          attributes: ["id"],
                      },
                  ],
              })
            : null;
        const userId = patient?.user?.id || null;
        if (!state) {
            await showMainMenu(
                conversation,
                parsed.contactId,
                "Hola. Soy el asistente de SaludVital.",
            );
        } else if (
            state.step === "identity_document" ||
            state.step === "identity_channel" ||
            state.step === "identity_code" ||
            state.step === "menu"
        ) {
            await handleSelection(conversation, parsed.contactId, text, userId, state);
        } else if (
            userId &&
            conversation.identity_verified_until &&
            new Date(conversation.identity_verified_until) > now
        ) {
            await handleSelection(conversation, parsed.contactId, text, userId, state);
        } else {
            await requireVerifiedPatient(conversation, parsed.contactId, state.intent);
        }
        await WhatsAppMessage.update(
            { processing_status: "Processed", processed_at: new Date() },
            {
                where: {
                    provider_message_id: parsed.providerMessageId,
                    provider_account_id: accountId,
                },
            },
        );
    } catch (error) {
        await WhatsAppMessage.update(
            { processing_status: "Failed", processed_at: new Date() },
            {
                where: {
                    provider_message_id: parsed.providerMessageId,
                    provider_account_id: accountId,
                },
            },
        );
        // Do not log webhook content, identity data, provider payloads, or credentials.
        console.error("WhatsApp chatbot message processing failed.", {
            conversationId: conversation.id,
            errorName: error?.name || "Error",
        });
    }
}

export function verifyMetaWebhookSignature(rawBody, signature, appSecret) {
    if (!Buffer.isBuffer(rawBody) || typeof signature !== "string" || !appSecret) return false;
    const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
    const receivedBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    return (
        receivedBuffer.length === expectedBuffer.length &&
        timingSafeEqual(receivedBuffer, expectedBuffer)
    );
}

export function verifyMetaWebhookChallenge(query) {
    const verifyToken = configuredString("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
    if (
        !verifyToken ||
        query["hub.mode"] !== "subscribe" ||
        query["hub.verify_token"] !== verifyToken ||
        typeof query["hub.challenge"] !== "string"
    ) {
        return null;
    }
    return query["hub.challenge"];
}

export async function processMetaWhatsAppWebhook(payload) {
    const accountId = getAccountId();
    if (!accountId || !Array.isArray(payload?.entry)) return;
    for (const entry of payload.entry) {
        for (const change of entry.changes || []) {
            const value = change.value || {};
            const phoneNumberId = value.metadata?.phone_number_id;
            if (phoneNumberId !== accountId || change.field !== "messages") continue;
            for (const status of value.statuses || [])
                await processMetaDeliveryStatus(status, accountId);
            for (const message of value.messages || [])
                await processInboundMessage(message, accountId);
        }
    }
}

export async function purgeExpiredWhatsAppMessageContent(referenceDate = new Date()) {
    const [updatedCount] = await WhatsAppMessage.update(
        { content: null },
        {
            where: {
                content: { [Op.ne]: null },
                content_expires_at: { [Op.lte]: referenceDate },
            },
        },
    );
    return updatedCount;
}

export async function expireInactiveWhatsAppIdentitySessions(referenceDate = new Date()) {
    return database.transaction(async (transaction) => {
        const [updatedCount] = await WhatsAppConversation.update(
            { identity_verified_until: null, chatbot_state: null },
            {
                where: {
                    identity_verified_until: { [Op.lte]: referenceDate },
                    patient_id: { [Op.ne]: null },
                },
                transaction,
            },
        );
        return updatedCount;
    });
}

export async function purgeExpiredWhatsAppVerificationCodes(referenceDate = new Date()) {
    return WhatsAppVerification.destroy({ where: { expires_at: { [Op.lte]: referenceDate } } });
}
