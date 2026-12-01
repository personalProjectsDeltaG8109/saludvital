const GRAPH_API_BASE_URL = "https://graph.facebook.com";
export const MAX_WHATSAPP_TEXT_LENGTH = 1024;

const TEMPLATE_CONFIGURATION = {
    appointment_confirmation: {
        nameKey: "META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME",
    },
    appointment_reminder: {
        nameKey: "META_WHATSAPP_REMINDER_TEMPLATE_NAME",
    },
    appointment_reschedule: {
        nameKey: "META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME",
    },
    appointment_cancellation: {
        nameKey: "META_WHATSAPP_CANCELLATION_TEMPLATE_NAME",
    },
};

function serviceError(message, retryable = false, deliveryOutcome = "rejected") {
    const error = new Error(message);
    error.retryable = retryable;
    error.deliveryOutcome = deliveryOutcome;
    return error;
}

function getMetaConfiguration() {
    const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID?.trim();
    const apiVersion = process.env.META_WHATSAPP_API_VERSION?.trim();

    if (!accessToken || !phoneNumberId || !apiVersion) {
        throw serviceError("La integración de WhatsApp Cloud API no está configurada.");
    }
    if (!/^v\d+\.\d+$/.test(apiVersion)) {
        throw serviceError("La versión de WhatsApp Cloud API no es válida.");
    }

    return { accessToken, phoneNumberId, apiVersion };
}

function normalizeRecipient(value) {
    const recipient = typeof value === "string" ? value.trim().replace(/^whatsapp:/, "") : "";
    if (!/^\+[1-9]\d{7,14}$/.test(recipient)) {
        throw serviceError("El destinatario de WhatsApp no tiene un formato internacional válido.");
    }
    return recipient.slice(1);
}

function getTemplate(eventType) {
    const templateConfiguration = TEMPLATE_CONFIGURATION[eventType];
    const templateName =
        templateConfiguration && process.env[templateConfiguration.nameKey]?.trim();
    const language = process.env.META_WHATSAPP_TEMPLATE_LANGUAGE?.trim();

    if (!templateConfiguration || !templateName || !language) {
        throw serviceError("La plantilla aprobada de WhatsApp no está configurada.");
    }

    return { templateConfiguration, templateName, language };
}

function buildTemplateParameters(inputVariables) {
    const variables = Array.isArray(inputVariables) ? inputVariables : [];
    if (variables.some((value) => typeof value !== "string" || !value.trim())) {
        throw serviceError("Las variables de la plantilla de WhatsApp no son válidas.");
    }
    return variables.map((value) => ({ type: "text", text: value.trim() }));
}

function isRetryableStatus(status, result) {
    if (typeof result?.error?.is_transient === "boolean") return result.error.is_transient;
    return status === 429;
}

function isAmbiguousStatus(status) {
    return status === 408 || status >= 500;
}

async function sendMetaRequest({ accessToken, phoneNumberId, apiVersion, recipient, template }) {
    let response;
    try {
        response = await fetch(`${GRAPH_API_BASE_URL}/${apiVersion}/${phoneNumberId}/messages`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
            },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: recipient,
                type: "template",
                template,
            }),
        });
    } catch {
        throw serviceError(
            "Meta no confirmó el resultado del mensaje de WhatsApp.",
            false,
            "unknown",
        );
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw serviceError(
            `Meta WhatsApp rechazó el mensaje (HTTP ${response.status}).`,
            isRetryableStatus(response.status, result),
            isAmbiguousStatus(response.status) ? "unknown" : "rejected",
        );
    }

    return { id: result.messages?.[0]?.id || null, status: "accepted" };
}

async function sendMetaPayload({ accessToken, phoneNumberId, apiVersion, recipient, payload }) {
    let response;
    try {
        response = await fetch(`${GRAPH_API_BASE_URL}/${apiVersion}/${phoneNumberId}/messages`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
            },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: recipient,
                ...payload,
            }),
        });
    } catch {
        throw serviceError("Meta no confirmó el resultado de la respuesta.", false, "unknown");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw serviceError(
            `Meta WhatsApp rechazó la respuesta (HTTP ${response.status}).`,
            isRetryableStatus(response.status, result),
            isAmbiguousStatus(response.status) ? "unknown" : "rejected",
        );
    }
    return { id: result.messages?.[0]?.id || null, status: "accepted" };
}

// Read-only Graph API access check; it does not send a WhatsApp message.
export async function verifyWhatsAppAccess() {
    let configuration;
    try {
        configuration = getMetaConfiguration();
    } catch {
        const error = serviceError("La configuración de Meta está incompleta.");
        error.statusCode = 503;
        throw error;
    }

    const { accessToken, phoneNumberId, apiVersion } = configuration;
    if (!/^\d+$/.test(phoneNumberId)) {
        const error = serviceError("El identificador del número de Meta no es válido.");
        error.statusCode = 503;
        throw error;
    }

    const endpoint = new URL(
        `${GRAPH_API_BASE_URL}/${apiVersion}/${encodeURIComponent(phoneNumberId)}`,
    );
    endpoint.searchParams.set("fields", "id");

    let response;
    try {
        response = await fetch(endpoint, {
            method: "GET",
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(10_000),
        });
    } catch {
        const error = serviceError("No fue posible comunicarse con Meta.");
        error.statusCode = 502;
        throw error;
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message =
            response.status === 401
                ? "Meta rechazó las credenciales configuradas. Revisa el token en el servidor."
                : response.status === 403
                  ? "Meta no permitió consultar el número. Revisa los permisos de la aplicación."
                  : `Meta no pudo verificar el acceso (HTTP ${response.status}).`;
        const error = serviceError(message);
        error.statusCode = 502;
        throw error;
    }

    if (String(result.id || "") !== phoneNumberId) {
        const error = serviceError("Meta respondió con un número distinto al configurado.");
        error.statusCode = 502;
        throw error;
    }

    return { status: "verified" };
}

export async function sendWhatsApp({ to, eventType, contentVariables }) {
    const recipient = normalizeRecipient(to);
    const { accessToken, phoneNumberId, apiVersion } = getMetaConfiguration();
    const { templateName, language } = getTemplate(eventType);
    const parameters = buildTemplateParameters(contentVariables);
    const template = {
        name: templateName,
        language: { code: language },
        ...(parameters.length ? { components: [{ type: "body", parameters }] } : {}),
    };

    return sendMetaRequest({
        accessToken,
        phoneNumberId,
        apiVersion,
        recipient,
        template,
    });
}

export async function sendWhatsAppReply({ to, text, options = [] }) {
    const recipient = normalizeRecipient(to);
    const { accessToken, phoneNumberId, apiVersion } = getMetaConfiguration();
    const messageText = typeof text === "string" ? text.trim() : "";
    if (!messageText || messageText.length > MAX_WHATSAPP_TEXT_LENGTH) {
        throw serviceError("La respuesta del chatbot no tiene un texto válido.");
    }

    const validOptions = Array.isArray(options)
        ? options.filter(
              (option) =>
                  option &&
                  /^[A-Za-z0-9:_-]{1,200}$/.test(option.id) &&
                  typeof option.title === "string" &&
                  option.title.trim().length > 0 &&
                  option.title.trim().length <= 24,
          )
        : [];
    const interactive = validOptions.length
        ? {
              type: "interactive",
              interactive: {
                  type: "list",
                  body: { text: messageText },
                  action: {
                      button: "Ver opciones",
                      sections: [
                          {
                              title: "SaludVital",
                              rows: validOptions.slice(0, 10).map((option) => ({
                                  id: option.id,
                                  title: option.title.trim(),
                                  ...(option.description
                                      ? { description: String(option.description).slice(0, 72) }
                                      : {}),
                              })),
                          },
                      ],
                  },
              },
          }
        : { type: "text", text: { body: messageText } };

    return sendMetaPayload({
        accessToken,
        phoneNumberId,
        apiVersion,
        recipient,
        payload: interactive,
    });
}
