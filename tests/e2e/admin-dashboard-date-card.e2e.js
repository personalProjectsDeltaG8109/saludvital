import { readFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import pug from "pug";

const dashboardStyles = await readFile(path.resolve("public/css/admin-dashboard.css"), "utf8");
const dateCardHtml = pug.renderFile("views/admin/partials/admin-date-card.pug", {
    dashboard: { generatedAt: "2026-12-01T16:00:00.000Z" },
});
const browser = await chromium.launch({ headless: true });

try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.setContent(`
        <!doctype html>
        <html lang="es">
            <head><title>Tarjeta de fecha</title></head>
            <body class="admin-app">
                <div class="admin-main-shell">
                    <main class="admin-dashboard">
                        <header class="admin-welcome-banner">
                            <div class="admin-welcome-copy">
                                <p class="admin-eyebrow">Panel administrativo</p>
                                <h1>¡Hola, Administrador!</h1>
                                <p>Aquí tienes un resumen general de la operación de SaludVital.</p>
                            </div>
                            ${dateCardHtml}
                        </header>
                    </main>
                </div>
            </body>
        </html>
    `);
    await page.addStyleTag({ content: dashboardStyles });

    const dateLabel = page.locator(".admin-date-label");
    if (!(await dateLabel.isVisible())) {
        throw new Error("The dashboard date card should be visible on desktop.");
    }
    if (!(await dateLabel.textContent()).match(/martes, 1 de diciembre de 2026/i)) {
        throw new Error("The dashboard date card should format the supplied date in Spanish.");
    }
    if ((await dateLabel.getAttribute("datetime")) !== "2026-12-01T16:00:00.000Z") {
        throw new Error("The displayed date should retain its machine-readable timestamp.");
    }
    if (!(await page.locator(".admin-date-icon svg").count())) {
        throw new Error("The dashboard date card should use its calendar vector icon.");
    }

    for (const width of [1440, 1280, 1024, 901]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(() => {
            const banner = document.querySelector(".admin-welcome-banner").getBoundingClientRect();
            const copy = document.querySelector(".admin-welcome-copy").getBoundingClientRect();
            const card = document.querySelector(".admin-date-card").getBoundingClientRect();
            return {
                bannerRight: banner.right,
                copyRight: copy.right,
                cardLeft: card.left,
                cardRight: card.right,
                documentWidth: document.documentElement.scrollWidth,
                viewportWidth: document.documentElement.clientWidth,
            };
        });

        if (layout.documentWidth > layout.viewportWidth) {
            throw new Error(`The dashboard date card causes horizontal overflow at ${width}px.`);
        }
        if (layout.copyRight > layout.cardLeft || layout.cardRight > layout.bannerRight) {
            throw new Error(`The dashboard welcome text and date card overlap at ${width}px.`);
        }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    if (await dateLabel.isVisible()) {
        throw new Error("The compact mobile welcome banner should keep the date card hidden.");
    }
    const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    if (mobileOverflow) {
        throw new Error("The mobile welcome banner should not cause horizontal overflow.");
    }

    const accessibility = await new AxeBuilder({ page }).analyze();
    if (accessibility.violations.length) {
        throw new Error(
            `The dashboard date card has accessibility violations: ${accessibility.violations
                .map((violation) => violation.id)
                .join(", ")}`,
        );
    }

    console.log("PASS: admin dashboard date card, Spanish date, responsive layout, and axe-core.");
} finally {
    await browser.close();
}
