(() => {
    const cards = [...document.querySelectorAll("[data-consultation-card]")];
    const searchInput = document.querySelector("[data-consultation-search]");
    const filterSelect = document.querySelector("[data-consultation-filter]");
    const emptyMessage = document.querySelector("[data-consultation-empty]");
    const detailPanel = document.querySelector("[data-consultation-detail]");
    const detailPlaceholder = document.querySelector("[data-clinical-detail-placeholder]");
    const detailLoading = document.querySelector("[data-clinical-detail-loading]");
    const detailError = document.querySelector("[data-clinical-detail-error]");
    const detailContent = document.querySelector("[data-clinical-detail-content]");
    let detailRequestVersion = 0;

    function createElement(tagName, className, text) {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = String(text);
        return element;
    }

    const recordTypes = {
        summary: {
            label: "Resumen",
            path: "M7 3h10v3h3v15H4V6h3V3Zm0 3h10V3H7v3Zm1 5h8m-8 4h8m-8 4h5",
        },
        diagnosis: {
            label: "Diagnóstico",
            path: "M7 3v5a5 5 0 0 0 10 0V3m-12 0h4m6 0h4m-7 10v3a5 5 0 0 0 10 0v-2m-2 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z",
        },
        treatment: {
            label: "Tratamiento",
            path: "m9 15 6-6m-8 9-2-2a4 4 0 0 1 0-6l4-4a4 4 0 0 1 6 0l2 2m-2-2 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0l-2-2",
        },
        order: {
            label: "Orden médica",
            path: "M8 3h8v3h4v15H4V6h4V3Zm0 3h8V3H8v3Zm0 5h8m-8 4h8m-8 4h5",
        },
        vitals: {
            label: "Signos vitales",
            path: "M3 12h4l3-7 4 14 3-7h4",
        },
    };

    function createRecordCard(type, title, consultationDate) {
        const definition = recordTypes[type];
        const card = createElement("article", "clinical-record-item clinical-record-" + type);
        const icon = createElement("span", "clinical-record-icon");
        icon.setAttribute("aria-hidden", "true");
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", definition.path);
        svg.append(path);
        icon.append(svg);

        const copy = createElement("div", "clinical-record-copy");
        const heading = createElement("div", "clinical-record-heading");
        heading.append(createElement("h3", null, title || definition.label));
        heading.append(createElement("span", "clinical-record-tag", definition.label));
        copy.append(heading);
        if (consultationDate) {
            copy.append(
                createElement("p", "clinical-record-date", "Consulta del " + consultationDate),
            );
        }
        card.append(icon, copy);
        return { card, copy };
    }

    function appendTextCard(container, type, title, value, consultationDate) {
        const { card, copy } = createRecordCard(type, title, consultationDate);
        copy.append(
            createElement(
                "p",
                "clinical-record-description",
                value || "No hay información registrada.",
            ),
        );
        container.append(card);
    }

    function appendTabHeading(panel, title, countLabel) {
        const heading = createElement("div", "clinical-record-section-heading");
        heading.append(createElement("h3", null, title));
        if (countLabel) heading.append(createElement("span", null, countLabel));
        panel.append(heading);
    }

    function createDetailTabs(record) {
        const tabList = createElement("div", "clinical-detail-tabs");
        tabList.setAttribute("role", "tablist");
        tabList.setAttribute("aria-label", "Secciones del detalle clínico");
        const panel = createElement("div", "clinical-detail-content");
        panel.id = "clinical-detail-tabpanel";
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", "clinical-detail-tab-summary");

        [
            ["summary", "Resumen"],
            ["diagnoses", "Diagnósticos"],
            ["treatments", "Tratamientos"],
        ].forEach(([key, label], index) => {
            const button = createElement("button", index === 0 ? "is-active" : "", label);
            button.type = "button";
            button.id = "clinical-detail-tab-" + key;
            button.tabIndex = index === 0 ? 0 : -1;
            button.setAttribute("role", "tab");
            button.setAttribute("aria-selected", String(index === 0));
            button.setAttribute("aria-controls", panel.id);
            button.dataset.detailTab = key;
            button.addEventListener("click", () => {
                tabList.querySelectorAll("[role='tab']").forEach((tab) => {
                    const selected = tab === button;
                    tab.classList.toggle("is-active", selected);
                    tab.setAttribute("aria-selected", String(selected));
                    tab.tabIndex = selected ? 0 : -1;
                });
                panel.setAttribute("aria-labelledby", button.id);
                renderTabContent(panel, record, key);
            });
            button.addEventListener("keydown", (event) => {
                const tabs = [...tabList.querySelectorAll("[role='tab']")];
                let nextIndex;
                if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
                else if (event.key === "ArrowLeft")
                    nextIndex = (index + tabs.length - 1) % tabs.length;
                else if (event.key === "Home") nextIndex = 0;
                else if (event.key === "End") nextIndex = tabs.length - 1;
                else return;
                event.preventDefault();
                tabs[nextIndex].focus();
                tabs[nextIndex].click();
            });
            tabList.append(button);
        });

        renderTabContent(panel, record, "summary");
        return { tabList, panel };
    }

    function appendFieldList(container, fields, className) {
        const available = fields.filter(
            ([, value]) => value !== null && value !== undefined && value !== "",
        );
        if (!available.length) return;
        const list = createElement("dl", className);
        available.forEach(([label, value]) => {
            const row = createElement("div");
            row.append(createElement("dt", null, label), createElement("dd", null, value));
            list.append(row);
        });
        container.append(list);
    }

    function recordCount(count) {
        return count + (count === 1 ? " registro" : " registros");
    }

    function renderTabContent(panel, record, tab) {
        panel.replaceChildren();
        const date = record.date_label;
        if (tab === "summary") {
            appendTabHeading(panel, "Resumen", "Información de la atención");
            appendTextCard(panel, "summary", "Motivo de consulta", record.symptoms, date);
            appendTextCard(
                panel,
                "summary",
                "Evaluación médica",
                record.clinical_notes || record.patient_feeling,
                date,
            );
            if (record.vital_signs && Object.keys(record.vital_signs).length) {
                const { card, copy } = createRecordCard("vitals", "Signos vitales", date);
                const labels = {
                    bloodPressure: "Presión arterial",
                    heartRate: "Frecuencia cardiaca",
                    temperature: "Temperatura",
                    weight: "Peso",
                    height: "Estatura",
                    bmi: "IMC",
                };
                appendFieldList(
                    copy,
                    Object.entries(record.vital_signs).map(([name, value]) => [
                        labels[name] || name.replaceAll("_", " "),
                        value,
                    ]),
                    "clinical-record-fields",
                );
                panel.append(card);
            }
            if (record.recommendations) {
                appendTextCard(panel, "summary", "Recomendaciones", record.recommendations, date);
            }
            return;
        }

        if (tab === "diagnoses") {
            const diagnoses = record.diagnoses || [];
            appendTabHeading(panel, "Diagnósticos", recordCount(diagnoses.length));
            if (!diagnoses.length) {
                panel.append(
                    createElement(
                        "p",
                        "clinical-tab-empty",
                        "No hay diagnósticos registrados para esta consulta.",
                    ),
                );
                return;
            }
            diagnoses.forEach((diagnosis) => {
                const { card, copy } = createRecordCard("diagnosis", diagnosis.diagnosis, date);
                if (diagnosis.notes) {
                    copy.append(createElement("p", "clinical-record-description", diagnosis.notes));
                }
                panel.append(card);
            });
            return;
        }

        const treatments = (record.prescriptions || []).flatMap(
            (prescription) => prescription.items || [],
        );
        const orders = record.medical_orders || [];
        appendTabHeading(panel, "Tratamientos", recordCount(treatments.length + orders.length));
        treatments.forEach((treatment) => {
            const { card, copy } = createRecordCard("treatment", treatment.medication_name, date);
            appendFieldList(
                copy,
                [
                    ["Dosis", treatment.dosage],
                    ["Frecuencia", treatment.frequency],
                    ["Duración", treatment.duration],
                ],
                "clinical-record-fields",
            );
            if (treatment.instructions) {
                const instructions = createElement("p", "clinical-record-description");
                instructions.append(
                    createElement("strong", null, "Indicaciones. "),
                    document.createTextNode(treatment.instructions),
                );
                copy.append(instructions);
            }
            panel.append(card);
        });
        orders.forEach((order) => appendTextCard(panel, "order", "Orden médica", order, date));
        if (!treatments.length && !orders.length) {
            panel.append(
                createElement(
                    "p",
                    "clinical-tab-empty",
                    "No hay tratamientos registrados para esta consulta.",
                ),
            );
        }
    }

    function renderConsultation(record) {
        const article = createElement("section", "clinical-detail-record is-active");
        const heading = createElement("div", "clinical-detail-heading");
        heading.append(createElement("h2", null, "Detalle de la consulta"));
        const printButton = createElement("button", "clinical-print-button", "Imprimir");
        printButton.type = "button";
        printButton.addEventListener("click", () => window.print());
        const closeButton = createElement(
            "button",
            "clinical-close-detail-button",
            "Cerrar detalle",
        );
        closeButton.type = "button";
        closeButton.dataset.closeConsultation = "";
        closeButton.addEventListener("click", closeConsultation);
        heading.append(printButton, closeButton);

        const summary = createElement("div", "clinical-visit-summary");
        summary.append(createElement("span", "clinical-visit-icon", "✚"));
        const copy = createElement("span", "clinical-visit-copy");
        copy.append(createElement("strong", null, record.specialty_label));
        copy.append(createElement("span", null, record.doctor_label));
        copy.append(createElement("small", null, record.specialty_label));
        summary.append(copy);
        const date = createElement("span", "clinical-visit-date");
        date.append(createElement("time", null, record.date_label));
        date.append(createElement("small", null, record.time_label));
        summary.append(date);

        const { tabList, panel } = createDetailTabs(record);
        article.append(heading, summary, tabList, panel);
        detailContent.replaceChildren(article);
    }

    function isCurrentDetailRequest(requestVersion, card) {
        return (
            requestVersion === detailRequestVersion &&
            !card.hidden &&
            card.classList.contains("is-selected")
        );
    }

    async function loadConsultation(card) {
        const requestVersion = ++detailRequestVersion;
        detailPlaceholder.hidden = true;
        detailError.hidden = true;
        detailLoading.hidden = false;
        detailContent.replaceChildren();
        try {
            if (card.dataset.previewDetail) {
                if (isCurrentDetailRequest(requestVersion, card)) {
                    renderConsultation(JSON.parse(card.dataset.previewDetail));
                }
                return;
            }
            const response = await fetch(
                `/api/patient/clinical-history/${encodeURIComponent(card.dataset.consultationId)}`,
                { headers: { Accept: "application/json" }, credentials: "same-origin" },
            );
            if (!response.ok) throw new Error("Clinical history detail request failed.");
            const payload = await response.json();
            if (!isCurrentDetailRequest(requestVersion, card)) return;
            renderConsultation(payload.consultation);
        } catch {
            if (isCurrentDetailRequest(requestVersion, card)) detailError.hidden = false;
        } finally {
            if (requestVersion === detailRequestVersion) detailLoading.hidden = true;
        }
    }

    function applyFilters() {
        const query = (searchInput?.value || "").trim().toLocaleLowerCase("es");
        const filter = filterSelect?.value || "all";
        let visibleCount = 0;
        cards.forEach((card) => {
            const matchesQuery = card.dataset.searchText.includes(query);
            const matchesFilter =
                filter === "all" ||
                (filter === "diagnosis" && card.dataset.hasDiagnosis === "true") ||
                (filter === "treatment" && card.dataset.hasTreatment === "true");
            card.hidden = !(matchesQuery && matchesFilter);
            if (!card.hidden) visibleCount += 1;
        });
        if (emptyMessage) emptyMessage.hidden = visibleCount > 0;
        const selectedCard = cards.find(
            (card) => card.classList.contains("is-selected") && !card.hidden,
        );
        if (!selectedCard) {
            const firstVisibleCard = cards.find((card) => !card.hidden);
            if (firstVisibleCard) selectConsultation(firstVisibleCard, false);
            else closeConsultation();
        }
    }

    function selectConsultation(card, shouldScroll = true) {
        cards.forEach((item) => {
            const selected = item === card;
            item.classList.toggle("is-selected", selected);
            item.setAttribute("aria-pressed", String(selected));
            item.setAttribute("aria-expanded", String(selected));
        });
        loadConsultation(card);
        if (shouldScroll && window.matchMedia("(max-width: 760px)").matches) {
            detailPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }

    function closeConsultation() {
        // Invalidate pending requests so a closed detail cannot reappear later.
        detailRequestVersion += 1;
        cards.forEach((card) => {
            card.classList.remove("is-selected");
            card.setAttribute("aria-pressed", "false");
            card.setAttribute("aria-expanded", "false");
        });
        detailContent.replaceChildren();
        detailError.hidden = true;
        detailLoading.hidden = true;
        detailPlaceholder.hidden = false;
    }

    cards.forEach((card) =>
        card.addEventListener("click", () => {
            if (card.classList.contains("is-selected")) closeConsultation();
            else selectConsultation(card);
        }),
    );
    searchInput?.addEventListener("input", applyFilters);
    filterSelect?.addEventListener("change", applyFilters);

    const initiallySelected = cards.find((card) => card.classList.contains("is-selected"));
    if (initiallySelected) loadConsultation(initiallySelected);
})();
