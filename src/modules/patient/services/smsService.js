const INALAMBRIA_API_BASE_URL = "https://api.inalambria.express/v1";
const MAX_SMS_LENGTH = 500;
const REQUEST_TIMEOUT_MS = 15_000;

function createSmsError(
    message,
    { statusCode = null, retryable = false, outcome = "rejected" } = {},
) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.retryable = retryable;
    error.deliveryOutcome = outcome;
    return error;
}

function validateSms(to, body) {
    const recipient = typeof to === "string" ? to.trim() : "";
    const message = typeof body === "string" ? body.trim() : "";

    if (!/^\+57\d{10}$/.test(recipient)) {
        throw createSmsError(
            "El destinatario debe ser un n\u00famero celular v\u00e1lido de Colombia.",
        );
    }
    if (!message || message.length > MAX_SMS_LENGTH) {
        throw createSmsError(`El mensaje SMS debe tener entre 1 y ${MAX_SMS_LENGTH} caracteres.`);
    }

    return { recipient, message };
}

function getApiKey() {
    const apiKey = process.env.INALAMBRIA_API_KEY?.trim();
    if (!apiKey) {
        throw createSmsError("La integraci\u00f3n de SMS no est\u00e1 configurada.");
    }
    return apiKey;
}

function authorizationHeaders(apiKey) {
    return {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
    };
}

function isRetryableStatus(status) {
    return status === 408 || status === 429 || status >= 500;
}

function isSafeJobId(value) {
    return typeof value === "string" && /^[A-Za-z0-9_-]{1,191}$/.test(value);
}

function getJobId(responseBody) {
    const candidate = responseBody?.jobId || responseBody?.id;
    return isSafeJobId(candidate) ? candidate : null;
}

async function readJsonResponse(response) {
    return response.json().catch(() => ({}));
}

async function requestProvider(path, options, failureMessage) {
    const apiKey = getApiKey();

    let response;
    try {
        response = await fetch(`${INALAMBRIA_API_BASE_URL}${path}`, {
            ...options,
            headers: authorizationHeaders(apiKey),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
    } catch {
        throw createSmsError("Inalambria Express no confirm\u00f3 el resultado de la solicitud.", {
            outcome: "unknown",
        });
    }

    const responseBody = await readJsonResponse(response);
    if (!response.ok) {
        const outcome = response.status === 408 || response.status >= 500 ? "unknown" : "rejected";
        throw createSmsError(`${failureMessage} (HTTP ${response.status}).`, {
            statusCode: response.status,
            retryable: isRetryableStatus(response.status),
            outcome,
        });
    }

    return responseBody;
}

export async function sendSms({ to, body }) {
    const { recipient, message } = validateSms(to, body);
    const responseBody = await requestProvider(
        "/messages/send",
        {
            method: "POST",
            body: JSON.stringify({ content: message, recipients: [recipient], async: true }),
        },
        "Inalambria Express rechaz\u00f3 el SMS",
    );
    const jobId = getJobId(responseBody);

    if (!jobId) {
        throw createSmsError(
            "Inalambria Express no devolvi\u00f3 una referencia v\u00e1lida para el SMS.",
            {
                outcome: "unknown",
            },
        );
    }

    return { id: jobId, status: "accepted" };
}

function normalizeStatus(value) {
    if (typeof value !== "string") return "unknown";
    const status = value.trim().toLowerCase();
    const supportedStatuses = new Set([
        "completed",
        "delivered",
        "failed",
        "in_progress",
        "pending",
        "processing",
        "queued",
        "running",
        "sent",
    ]);
    return supportedStatuses.has(status) ? status : "unknown";
}

function providerMessageStatus(responseBody) {
    const result = responseBody?.result || responseBody;
    const consumptions = result?.consumptions || responseBody?.consumptions;
    const firstConsumption = Array.isArray(consumptions) ? consumptions[0] : null;
    return normalizeStatus(firstConsumption?.status || result?.messageStatus);
}

export async function getInalambriaSmsJobStatus(jobId) {
    if (!isSafeJobId(jobId)) {
        throw createSmsError("La referencia del SMS no es v\u00e1lida.");
    }

    const responseBody = await requestProvider(
        `/messages/job/${encodeURIComponent(jobId)}`,
        { method: "GET" },
        "Inalambria Express no pudo consultar el estado del SMS",
    );
    const jobStatus = normalizeStatus(responseBody?.status);
    const messageStatus = providerMessageStatus(responseBody);
    const deliveryStatus =
        messageStatus === "delivered" || messageStatus === "failed" ? messageStatus : null;

    return { jobId, jobStatus, messageStatus, deliveryStatus };
}

export async function verifyInalambriaExpressAccess() {
    await requestProvider(
        "/messages/balance",
        { method: "GET" },
        "Inalambria Express no confirm\u00f3 el acceso",
    );
    return { status: "verified" };
}
