const GRAPH_API_BASE_URL = "https://graph.facebook.com";
const TEMPLATE_STATUS_LABELS = {
    APPROVED: "Aprobada",
    IN_APPEAL: "En apelación",
    PENDING: "Pendiente de revisión",
    REJECTED: "Rechazada",
    PENDING_DELETION: "Pendiente de eliminación",
    DELETED: "Eliminada",
    DISABLED: "Deshabilitada",
    PAUSED: "Pausada",
    LIMIT_EXCEEDED: "Límite de envío alcanzado",
    ARCHIVED: "Archivada",
};

const TEMPLATE_CATEGORY_LABELS = {
    UTILITY: "Utilidad",
    MARKETING: "Marketing",
    AUTHENTICATION: "Autenticación",
};

const SUPPORTED_NOTIFICATION_TEMPLATES = [
    {
        eventType: "appointment_confirmation",
        name: "Confirmación de cita",
        purpose: "Confirmar al paciente que su cita fue creada.",
        environmentKey: "META_WHATSAPP_CONFIRMATION_TEMPLATE_NAME",
    },
    {
        eventType: "appointment_reminder",
        name: "Recordatorio de cita",
        purpose: "Recordar al paciente una cita programada.",
        environmentKey: "META_WHATSAPP_REMINDER_TEMPLATE_NAME",
    },
    {
        eventType: "appointment_reschedule",
        name: "Reprogramación de cita",
        purpose: "Informar al paciente que su cita fue reprogramada.",
        environmentKey: "META_WHATSAPP_RESCHEDULE_TEMPLATE_NAME",
    },
    {
        eventType: "appointment_cancellation",
        name: "Cancelación de cita",
        purpose: "Informar al paciente que su cita fue cancelada.",
        environmentKey: "META_WHATSAPP_CANCELLATION_TEMPLATE_NAME",
    },
];

function createTemplateCheckError(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function readConfiguredTemplateName(template, environment) {
    return environment[template.environmentKey]?.trim() || "";
}

function mapProviderTemplate(template, providerTemplate) {
    const status =
        typeof providerTemplate?.status === "string" ? providerTemplate.status.toUpperCase() : "";
    const category =
        typeof providerTemplate?.category === "string"
            ? providerTemplate.category.toUpperCase()
            : "";

    return {
        ...template,
        configured: true,
        configurationStatus: "Configured",
        providerStatus: Object.hasOwn(TEMPLATE_STATUS_LABELS, status) ? status : "UnknownStatus",
        providerStatusLabel: TEMPLATE_STATUS_LABELS[status] || "Estado no reconocido por Meta",
        providerCategory: Object.hasOwn(TEMPLATE_CATEGORY_LABELS, category) ? category : null,
        providerCategoryLabel: TEMPLATE_CATEGORY_LABELS[category] || "No informada por Meta",
        language: providerTemplate.language,
        providerChecked: true,
    };
}

function mapNotFoundTemplate(template, language) {
    return {
        ...template,
        configured: true,
        configurationStatus: "Configured",
        providerStatus: "NotFound",
        providerStatusLabel: "No encontrada en Meta",
        providerCategory: null,
        providerCategoryLabel: "No informada por Meta",
        language,
        providerChecked: true,
    };
}

async function getMetaTemplate({
    accessToken,
    businessAccountId,
    apiVersion,
    templateName,
    language,
    fetchImplementation,
}) {
    const endpoint = new URL(
        `${GRAPH_API_BASE_URL}/${apiVersion}/${encodeURIComponent(businessAccountId)}/message_templates`,
    );
    endpoint.searchParams.set("fields", "name,status,language,category");
    endpoint.searchParams.set("name", templateName);
    endpoint.searchParams.set("language", language);

    let response;
    try {
        response = await fetchImplementation(endpoint, {
            method: "GET",
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(10_000),
        });
    } catch {
        throw createTemplateCheckError(
            "No fue posible comunicarse con Meta para consultar las plantillas.",
            502,
        );
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message =
            response.status === 401 || response.status === 403
                ? "Meta rechazó la consulta. Verifica el token y el permiso para administrar plantillas de WhatsApp."
                : "Meta no pudo consultar las plantillas en este momento. Inténtalo de nuevo más tarde.";
        throw createTemplateCheckError(message, response.status === 429 ? 503 : 502);
    }

    if (!Array.isArray(result.data)) {
        throw createTemplateCheckError(
            "Meta devolvió una respuesta que la aplicación no pudo interpretar.",
            502,
        );
    }

    return (
        result.data.find(
            (item) =>
                item?.name === templateName &&
                item?.language?.toLowerCase() === language.toLowerCase(),
        ) || null
    );
}

function validateMetaTemplateConfiguration(environment) {
    const businessAccountId = environment.META_WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
    const accessToken = environment.META_WHATSAPP_ACCESS_TOKEN?.trim();
    const apiVersion = environment.META_WHATSAPP_API_VERSION?.trim();
    const language = environment.META_WHATSAPP_TEMPLATE_LANGUAGE?.trim();

    if (!businessAccountId || !accessToken || !apiVersion || !language) {
        throw createTemplateCheckError(
            "Falta configurar el WABA ID, el token, la versión de API o el idioma de las plantillas en el servidor.",
            503,
        );
    }

    if (!/^\d+$/.test(businessAccountId) || !/^v\d+\.\d+$/.test(apiVersion)) {
        throw createTemplateCheckError(
            "El WABA ID o la versión de Graph API no tienen un formato válido.",
            503,
        );
    }

    if (!/^[a-z]{2,3}(?:[_-][a-zA-Z]{2,4})?$/.test(language)) {
        throw createTemplateCheckError("El idioma configurado para Meta no es válido.", 503);
    }

    return { businessAccountId, accessToken, apiVersion, language };
}

export function getAdminWhatsAppTemplateConfiguration(environment = process.env) {
    const language = environment.META_WHATSAPP_TEMPLATE_LANGUAGE?.trim() || null;

    return SUPPORTED_NOTIFICATION_TEMPLATES.map((template) => {
        const configured = Boolean(readConfiguredTemplateName(template, environment));
        return {
            eventType: template.eventType,
            name: template.name,
            purpose: template.purpose,
            configured,
            configurationStatus: configured ? "Configured" : "NotConfigured",
            providerStatus: "Unknown",
            providerStatusLabel: "No consultada",
            providerCategory: null,
            providerCategoryLabel: "No consultada",
            language: configured ? language : null,
            providerChecked: false,
        };
    });
}

// Query only the application templates configured for this deployment.
export async function checkAdminWhatsAppTemplateStatus({
    environment = process.env,
    fetchImplementation = globalThis.fetch,
} = {}) {
    const templates = getAdminWhatsAppTemplateConfiguration(environment);
    const configuredTemplates = SUPPORTED_NOTIFICATION_TEMPLATES.filter((template) =>
        readConfiguredTemplateName(template, environment),
    );

    if (configuredTemplates.length === 0) {
        return {
            checkedAt: new Date().toISOString(),
            templates,
            message: "No hay nombres de plantillas configurados para consultar en Meta.",
        };
    }

    const { businessAccountId, accessToken, apiVersion, language } =
        validateMetaTemplateConfiguration(environment);
    const resultsByName = new Map();

    for (const template of configuredTemplates) {
        const templateName = readConfiguredTemplateName(template, environment);
        if (!/^[a-zA-Z0-9_]{1,512}$/.test(templateName)) {
            throw createTemplateCheckError(
                "Uno de los nombres de plantilla configurados tiene un formato no válido.",
                503,
            );
        }

        if (!resultsByName.has(templateName)) {
            const providerTemplate = await getMetaTemplate({
                accessToken,
                businessAccountId,
                apiVersion,
                templateName,
                language,
                fetchImplementation,
            });
            resultsByName.set(templateName, providerTemplate);
        }
    }

    const checkedTemplates = templates.map((template) => {
        const configuredName = readConfiguredTemplateName(
            SUPPORTED_NOTIFICATION_TEMPLATES.find(
                (candidate) => candidate.eventType === template.eventType,
            ),
            environment,
        );

        if (!configuredName) return template;

        const providerTemplate = resultsByName.get(configuredName);
        return providerTemplate
            ? mapProviderTemplate(template, providerTemplate)
            : mapNotFoundTemplate(template, language);
    });

    return {
        checkedAt: new Date().toISOString(),
        templates: checkedTemplates,
        message: "Meta devolvió el estado actual de las plantillas configuradas.",
    };
}
