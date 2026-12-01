import { readFile } from "node:fs/promises";
import path from "node:path";
import pug from "pug";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { getAdminNotificationSettings } from "../../src/modules/admin/services/adminNotificationSettingsService.js";

const testEnvironment = {
    NODE_ENV: "test",
    NOTIFICATION_DELIVERY_ENABLED: "true",
    META_WHATSAPP_ACCESS_TOKEN: "test-token",
    META_WHATSAPP_PHONE_NUMBER_ID: "123456789",
    META_WHATSAPP_API_VERSION: "v25.0",
    RESEND_API_KEY: "test-resend-key",
    RESEND_FROM_EMAIL: "notifications@saludvital.local",
    INALAMBRIA_API_KEY: "test-inalambria-api-key",
    NOTIFICATION_TEST_RECIPIENTS: "allowed@example.test,+573137498332",
};
const originalEnvironment = Object.fromEntries(
    Object.keys(testEnvironment).map((key) => [key, process.env[key]]),
);
Object.assign(process.env, testEnvironment);
const dashboardStyles = await readFile(path.resolve("public/css/admin-dashboard.css"), "utf8");
const notificationStyles = await readFile(
    path.resolve("public/css/admin-notifications.css"),
    "utf8",
);
const settings = getAdminNotificationSettings();
for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
}
const html = pug
    .renderFile(path.resolve("views/admin/notification-settings.pug"), {
        pageTitle: "Configuración de notificaciones | SaludVital",
        adminName: "Administradora de prueba",
        settings,
    })
    .replace("<head>", '<head><base href="http://localhost/">');
const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    await page.setContent(html);
    await page.addStyleTag({ content: dashboardStyles });
    await page.addStyleTag({ content: notificationStyles });
    await page.addScriptTag({ path: path.resolve("public/js/admin-notification-settings.js") });

    if ((await page.locator(".admin-notification-settings-card").count()) !== 3) {
        throw new Error("The settings page should render the three supported providers.");
    }
    if (
        (await page
            .locator('.admin-notification-settings-icon.is-whatsapp img[src*="whatsapp"]')
            .count()) !== 1 ||
        (await page
            .locator(
                '.admin-notification-settings-icon.is-email use[href="#admin-whatsapp-icon-mail"]',
            )
            .count()) !== 1 ||
        (await page
            .locator(
                '.admin-notification-settings-icon.is-sms use[href="#admin-whatsapp-icon-phone"]',
            )
            .count()) !== 1
    ) {
        throw new Error("Each provider should use its matching project channel icon.");
    }
    if (
        (await page
            .getByRole("link", { name: "Volver a notificaciones" })
            .locator(
                ".admin-notification-settings-backlink-svg use[href='#admin-whatsapp-icon-file-text']",
            )
            .count()) !== 1
    ) {
        throw new Error("The return link should use the shared history icon instead of an arrow.");
    }
    if (
        (await page
            .locator(".admin-notifications-heading-icon use[href='#admin-whatsapp-icon-settings']")
            .count()) !== 1
    ) {
        throw new Error("The page heading should show the shared settings gear icon.");
    }
    if (await page.getByText("Conectado", { exact: true }).count()) {
        throw new Error(
            "Environment configuration must not be presented as provider connectivity.",
        );
    }
    if (await page.getByRole("button", { name: /guardar|editar/i }).count()) {
        throw new Error("Unsupported operational settings must remain read-only.");
    }

    await page.route("**/api/admin/notifications/settings/check", async (route) => {
        const body = route.request().postDataJSON();
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                channel: body.channel,
                status: body.action === "verify" ? "verified" : "accepted",
                message:
                    body.action === "verify" && body.channel === "whatsapp"
                        ? "Meta confirmó el acceso al número configurado."
                        : body.action === "verify"
                          ? "Inalambria Express confirmó el acceso configurado."
                          : "El proveedor aceptó la prueba; esto no confirma la entrega.",
            }),
        });
    });

    if (await page.getByText("Estado según configuración local").count()) {
        throw new Error("The page must not repeat a generic local configuration status.");
    }

    await page
        .locator('[data-channel="sms"] [data-provider-operation-status]')
        .getByText("Sin comprobar")
        .waitFor();
    await page.getByRole("button", { name: "Verificar acceso con Meta" }).click();
    await page
        .locator('[data-channel="whatsapp"] [data-provider-check-result]')
        .getByText("Meta confirmó el acceso al número configurado.")
        .waitFor();
    await page
        .locator('[data-channel="whatsapp"] [data-provider-operation-status]')
        .getByText("Acceso a Meta verificado")
        .waitFor();

    await page
        .locator('[data-channel="email"] [data-provider-recipient]')
        .fill("allowed@example.test");
    await page.getByRole("button", { name: "Enviar correo de prueba" }).click();
    await page
        .locator('[data-channel="email"] [data-provider-check-result]')
        .getByText("El proveedor aceptó la prueba; esto no confirma la entrega.")
        .waitFor();
    await page
        .locator('[data-channel="email"] [data-provider-operation-status]')
        .getByText("Correo aceptado; entrega sin confirmar")
        .waitFor();

    await page.getByRole("button", { name: "Verificar acceso con Inalambria Express" }).click();
    await page
        .locator('[data-channel="sms"] [data-provider-check-result]')
        .getByText("Inalambria Express confirmó el acceso configurado.")
        .waitFor();
    await page
        .locator('[data-channel="sms"] [data-provider-operation-status]')
        .getByText("Acceso a Inalambria Express verificado")
        .waitFor();
    await page.locator('[data-channel="sms"] [data-provider-recipient]').fill("+573137498332");
    await page.getByRole("button", { name: "Enviar SMS de prueba" }).click();
    await page
        .locator('[data-channel="sms"] [data-provider-check-result]')
        .getByText("El proveedor aceptó la prueba; esto no confirma la entrega.")
        .waitFor();
    await page
        .locator('[data-channel="sms"] [data-provider-operation-status]')
        .getByText("SMS aceptado; entrega sin confirmar")
        .waitFor();
    for (const width of [320, 375, 430, 760, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => {
            const cards = [...document.querySelectorAll(".admin-notification-settings-card")].map(
                (card) => {
                    const { left, right, top, bottom } = card.getBoundingClientRect();
                    return { left, right, top, bottom };
                },
            );
            const cardOverlap = cards.some((card, index) =>
                cards
                    .slice(index + 1)
                    .some(
                        (other) =>
                            card.left < other.right - 1 &&
                            card.right > other.left + 1 &&
                            card.top < other.bottom - 1 &&
                            card.bottom > other.top + 1,
                    ),
            );

            return {
                viewportWidth: document.documentElement.clientWidth,
                pageWidth: document.documentElement.scrollWidth,
                cardOverlap,
            };
        });
        if (dimensions.pageWidth > dimensions.viewportWidth) {
            throw new Error(`Horizontal overflow at ${width}px: ${JSON.stringify(dimensions)}.`);
        }
        if (dimensions.cardOverlap) {
            throw new Error(`Notification settings cards overlap at ${width}px.`);
        }
    }

    const accessibility = await new AxeBuilder({ page }).analyze();
    if (accessibility.violations.length) {
        throw new Error(
            `Accessibility violations: ${JSON.stringify(
                accessibility.violations.map(({ id, nodes }) => ({
                    id,
                    targets: nodes.map(({ target }) => target),
                })),
            )}`,
        );
    }

    console.log(
        "PASS: notification provider checks, safe UI feedback, read-only settings, responsive widths, and axe-core.",
    );
} finally {
    await browser.close();
}
