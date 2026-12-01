const providerCheckForms = [...document.querySelectorAll("[data-provider-check-form]")];

function getProviderStatusLabel(channel, status) {
    const labels = {
        "whatsapp:verified": "Acceso a Meta verificado",
        "sms:verified": "Acceso a Inalambria Express verificado",
        "email:accepted": "Correo aceptado; entrega sin confirmar",
        "sms:accepted": "SMS aceptado; entrega sin confirmar",
        "sms:delivered": "SMS entregado",
        "sms:failed": "SMS no entregado",
    };

    return labels[channel + ":" + status] || "Resultado de la comprobaci\u00f3n disponible abajo";
}

function updateProviderStatus(form, label) {
    const card = form.closest("[data-provider-check-card]");
    const status = card?.querySelector("[data-provider-operation-status]");
    if (status) status.textContent = label;
}

providerCheckForms.forEach((form) => {
    form.addEventListener("submit", async (event) => {
        event.preventDefault();

        const button = event.submitter || form.querySelector("[type='submit']");
        const result = form.querySelector("[data-provider-check-result]");
        const recipientInput = form.querySelector("[data-provider-recipient]");
        const action =
            event.submitter?.dataset.checkAction ||
            (form.dataset.channel === "whatsapp" ? "verify" : "test-send");
        const requestBody = { channel: form.dataset.channel, action };

        if (recipientInput && action === "test-send") {
            if (!recipientInput.reportValidity()) return;
            requestBody.recipient = recipientInput.value.trim();
        }

        result.hidden = false;
        result.className = "admin-notification-check-result is-loading";
        updateProviderStatus(
            form,
            action === "verify" ? "Verificando acceso\u2026" : "Enviando prueba\u2026",
        );
        result.textContent =
            action === "verify" ? "Verificando el acceso…" : "Enviando el mensaje de prueba…";
        button.disabled = true;

        try {
            const response = await fetch("/api/admin/notifications/settings/check", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(requestBody),
            });
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(data.message || "No fue posible comprobar el canal.");
            }

            result.className = `admin-notification-check-result is-${data.status}`;
            result.textContent = data.message;
            updateProviderStatus(form, getProviderStatusLabel(form.dataset.channel, data.status));
        } catch (error) {
            updateProviderStatus(
                form,
                action === "verify" ? "Acceso no verificado" : "Prueba sin confirmar",
            );
            result.className = "admin-notification-check-result is-error";
            result.textContent = error.message || "No fue posible comprobar el canal.";
        } finally {
            button.disabled = false;
        }
    });
});
