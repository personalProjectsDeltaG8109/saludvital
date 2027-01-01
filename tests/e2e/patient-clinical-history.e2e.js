import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import pug from "pug";

const cssFiles = [
    "public/css/app.css",
    "public/css/patient-dashboard.css",
    "public/css/patient-clinical-history.css",
];
const styles = await Promise.all(cssFiles.map((file) => readFile(path.resolve(file), "utf8")));
const consultations = [
    {
        id: 42,
        doctor_label: "Dra. Laura Vélez",
        specialty_label: "Medicina General",
        date_label: "15 oct 2026",
        time_label: "08:00 a. m. - 08:30 a. m.",
        diagnosis_count: 1,
        treatment_count: 1,
    },
    {
        id: 43,
        doctor_label: "Dr. Andrés Torres",
        specialty_label: "Cardiología",
        date_label: "20 sep 2026",
        time_label: "09:00 a. m. - 09:30 a. m.",
        diagnosis_count: 0,
        treatment_count: 0,
    },
];
const html = pug.renderFile("views/patient/clinical-history.pug", {
    pageTitle: "Historial clínico | SaludVital",
    activeNav: "clinical-history",
    patientName: "Paciente de prueba",
    patientPhotoUrl: null,
    notificationCount: 0,
    notificationLabel: "Notificaciones",
    welcomeMessage: "Consulta tus atenciones médicas.",
    consultations,
    totals: { consultations: 2, diagnoses: 1, treatments: 1 },
    pagination: { page: 1, pageSize: 10, total: 2, totalPages: 1, firstResult: 1, lastResult: 2 },
    previewMode: false,
    previewAvailable: false,
});
const script = await readFile(path.resolve("public/js/patient-clinical-history.js"), "utf8");
const browser = await chromium.launch({ headless: true });

try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.setContent(html);
    for (const style of styles) await page.addStyleTag({ content: style });
    await page.evaluate(() => {
        window.fetch = async (url) => {
            const consultationId = Number(url.split("/").pop());
            const consultation = {
                id: consultationId,
                specialty_label: consultationId === 42 ? "Medicina General" : "Cardiología",
                doctor_label: consultationId === 42 ? "Dra. Laura Vélez" : "Dr. Andrés Torres",
                date_label: consultationId === 42 ? "15 oct 2026" : "20 sep 2026",
                time_label: "08:00 a. m. - 08:30 a. m.",
                symptoms: "Consulta de control",
                clinical_notes: "Notas de seguimiento",
                vital_signs: consultationId === 42 ? { heartRate: 72 } : {},
                diagnoses:
                    consultationId === 42
                        ? [
                              {
                                  diagnosis: "Diagnóstico de demostración",
                                  notes: "Nota clínica de prueba con una descripción suficientemente larga para comprobar que se distribuye por el ancho disponible.",
                              },
                              { diagnosis: "Segundo registro de prueba", notes: "" },
                          ]
                        : [],
                prescriptions:
                    consultationId === 42
                        ? [
                              {
                                  items: [
                                      {
                                          medication_name: "Tratamiento de demostración",
                                          dosage: "Dosis de prueba",
                                          frequency: "Frecuencia de prueba",
                                          duration: "Duración de prueba",
                                          instructions:
                                              "Indicaciones ficticias para verificar el diseño.",
                                      },
                                  ],
                              },
                          ]
                        : [],
                medical_orders: consultationId === 42 ? ["Orden ficticia de prueba"] : [],
                recommendations: consultationId === 42 ? "Recomendación de prueba" : null,
            };
            return { ok: true, json: async () => ({ consultation }) };
        };
    });
    await page.addScriptTag({ content: script });

    assert.equal(await page.locator('[data-detail-tab="documents"]').count(), 0);
    const tabs = page.locator("[data-consultation-detail] [data-detail-tab]");
    await tabs.first().waitFor({ state: "visible" });
    assert.equal(await tabs.count(), 3);
    assert.equal(await page.getByText("Consulta de control").isVisible(), true);
    assert.equal(await page.getByText("Frecuencia cardiaca").isVisible(), true);

    await tabs.first().focus();
    await page.keyboard.press("ArrowRight");
    const diagnoses = page.locator(".clinical-record-diagnosis");
    assert.equal(await diagnoses.count(), 2);
    assert.equal(await tabs.nth(1).getAttribute("aria-selected"), "true");
    assert.equal(await page.getByText("2 registros").isVisible(), true);
    assert.equal(await page.getByText("Diagnóstico de demostración").isVisible(), true);

    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator(".clinical-record-treatment").count(), 1);
    assert.equal(await page.locator(".clinical-record-order").count(), 1);
    assert.equal(await page.getByText("Dosis de prueba").isVisible(), true);
    assert.equal(
        await page.getByText("Indicaciones ficticias para verificar el diseño.").isVisible(),
        true,
    );

    const search = page.locator("[data-consultation-search]");
    const cards = page.locator("[data-consultation-card]");
    await search.fill("Laura");
    assert.equal(await cards.nth(0).isVisible(), true);
    assert.equal(await cards.nth(1).isVisible(), false);
    await search.fill("Cardiología");
    assert.equal(await cards.nth(0).isVisible(), false);
    assert.equal(await cards.nth(1).isVisible(), true);
    await search.fill("20 sep 2026");
    assert.equal(await cards.nth(1).isVisible(), true);

    await search.fill("");
    const filter = page.locator("[data-consultation-filter]");
    await filter.selectOption("diagnosis");
    assert.equal(await cards.nth(0).isVisible(), true);
    assert.equal(await cards.nth(1).isVisible(), false);
    await filter.selectOption("treatment");
    assert.equal(await cards.nth(0).isVisible(), true);
    assert.equal(await cards.nth(1).isVisible(), false);
    await filter.selectOption("all");

    const treatmentTab = page.locator('[data-consultation-detail] [data-detail-tab="treatments"]');
    await treatmentTab.focus();
    await page.keyboard.press("Enter");
    assert.equal(await treatmentTab.getAttribute("aria-selected"), "true");
    assert.equal(
        await page.locator('[data-consultation-detail] [role="tabpanel"]').isVisible(),
        true,
    );

    for (const width of [320, 375, 760, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        const cardLayout = await page.locator(".clinical-record-item").evaluateAll((cards) =>
            cards.map((card) => {
                const copy = card.querySelector(".clinical-record-copy");
                return {
                    card: card.getBoundingClientRect().width,
                    copy: copy.getBoundingClientRect().width,
                    overflow: copy.scrollWidth > copy.clientWidth,
                };
            }),
        );
        assert.ok(
            cardLayout.every((entry) => entry.copy > entry.card * 0.55 && !entry.overflow),
            "Clinical card text must use the available width at " + width + "px.",
        );
        assert.equal(overflow, false, `Clinical history must not overflow at ${width}px.`);
    }

    await cards.nth(1).click();
    await tabs.nth(1).click();
    assert.equal(
        await page.getByText("No hay diagnósticos registrados para esta consulta.").isVisible(),
        true,
    );
    await tabs.nth(2).click();
    assert.equal(
        await page.getByText("No hay tratamientos registrados para esta consulta.").isVisible(),
        true,
    );

    const racePage = await context.newPage();
    await racePage.setContent(html);
    for (const style of styles) await racePage.addStyleTag({ content: style });
    await racePage.evaluate(() => {
        window.__clinicalRequests = [];
        window.fetch = (url) =>
            new Promise((resolve, reject) => {
                const consultationId = Number(url.split("/").pop());
                window.__clinicalRequests.push({ consultationId, resolve, reject });
            });
    });
    await racePage.addScriptTag({ content: script });

    async function waitForRequestCount(count) {
        await racePage.waitForFunction(
            (expectedCount) => window.__clinicalRequests.length >= expectedCount,
            count,
        );
    }

    function createConsultationDetail(consultationId, doctorLabel) {
        return {
            id: consultationId,
            specialty_label: `Especialidad ${consultationId}`,
            doctor_label: doctorLabel,
            date_label: "15 oct 2026",
            time_label: "08:00 a. m. - 08:30 a. m.",
            symptoms: "Consulta de prueba",
            clinical_notes: "Notas de prueba",
            vital_signs: {},
            diagnoses: [],
            prescriptions: [],
            medical_orders: [],
        };
    }

    async function resolveClinicalRequest(requestIndex, consultation) {
        await racePage.evaluate(
            ({ index, detail }) =>
                window.__clinicalRequests[index].resolve({
                    ok: true,
                    json: async () => ({ consultation: detail }),
                }),
            { index: requestIndex, detail: consultation },
        );
    }

    async function rejectClinicalRequest(requestIndex) {
        await racePage.evaluate(
            (index) => window.__clinicalRequests[index].reject(new Error("Request failed.")),
            requestIndex,
        );
    }

    const raceCards = racePage.locator("[data-consultation-card]");
    await waitForRequestCount(1);
    await raceCards.nth(1).click();
    await waitForRequestCount(2);
    await resolveClinicalRequest(1, createConsultationDetail(43, "Doctor B"));
    await racePage.getByText("Doctor B").waitFor({ state: "visible" });
    await resolveClinicalRequest(0, createConsultationDetail(42, "Doctor A"));
    await racePage.waitForTimeout(20);
    assert.equal(
        await racePage
            .locator(".clinical-visit-copy")
            .innerText()
            .then((text) => text.includes("Doctor B")),
        true,
    );
    assert.equal(await raceCards.nth(1).getAttribute("aria-pressed"), "true");

    await raceCards.nth(0).click();
    await waitForRequestCount(3);
    await raceCards.nth(1).click();
    await waitForRequestCount(4);
    await rejectClinicalRequest(2);
    await resolveClinicalRequest(3, createConsultationDetail(43, "Doctor B"));
    await racePage.getByText("Doctor B").waitFor({ state: "visible" });
    assert.equal(await racePage.locator("[data-clinical-detail-error]").isVisible(), false);

    await raceCards.nth(0).click();
    await waitForRequestCount(5);
    await raceCards.nth(0).click();
    await resolveClinicalRequest(4, createConsultationDetail(42, "Doctor A"));
    await racePage.locator("[data-clinical-detail-placeholder]").waitFor({ state: "visible" });
    assert.equal(await racePage.locator("[data-clinical-detail-content]").innerText(), "");

    await raceCards.nth(1).click();
    await waitForRequestCount(6);
    await racePage.locator("[data-consultation-search]").fill("Laura");
    await waitForRequestCount(7);
    await resolveClinicalRequest(5, createConsultationDetail(43, "Doctor B"));
    await resolveClinicalRequest(6, createConsultationDetail(42, "Doctor A"));
    await racePage.getByText("Doctor A").waitFor({ state: "visible" });
    assert.equal(await raceCards.nth(0).getAttribute("aria-pressed"), "true");
    assert.equal(await racePage.locator("[data-clinical-detail-error]").isVisible(), false);

    const accessibility = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(accessibility.violations, []);
    console.log(
        "Patient clinical history detail races, filters, responsive layout, and accessibility passed.",
    );
} finally {
    await browser.close();
}
