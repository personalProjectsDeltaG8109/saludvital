import { readFile } from "node:fs/promises";
import path from "node:path";
import pug from "pug";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const dashboardStyles = await readFile(path.resolve("public/css/admin-dashboard.css"), "utf8");
const notificationsStyles = await readFile(
    path.resolve("public/css/admin-notifications.css"),
    "utf8",
);
const notificationsScript = await readFile(
    path.resolve("public/js/admin-notifications.js"),
    "utf8",
);

const html = pug
    .renderFile(path.resolve("views/admin/notifications.pug"), {
        pageTitle: "Notificaciones | SaludVital",
        adminName: "Administradora de prueba",
    })
    .replace("<head>", '<head><base href="http://localhost/">');

const notification = {
    id: 1,
    eventType: "Recordatorio de cita",
    messagePreview: '<img src=x onerror="alert(1)">',
    channel: "WhatsApp",
    recipientName: "Paciente de prueba",
    maskedRecipient: "••• 8332",
    occurredAt: "2026-10-30T15:00:00.000Z",
    applicationStatus: "Aceptado por el proveedor",
    applicationTone: "success",
    providerStatus: "Entregado por Meta",
    failureSummary: null,
};

const smsNotification = {
    ...notification,
    id: 2,
    channel: "SMS",
    providerStatus: "Entregado por Inalambria",
};

const emailNotification = {
    ...notification,
    id: 3,
    channel: "Correo electrónico",
    providerStatus: "Sin confirmación final del proveedor",
};

function responseData(pageNumber, rows = [notification]) {
    return {
        period: { days: 30, start: "2026-10-01T05:00:00.000Z", end: "2026-10-31T05:00:00.000Z" },
        summary: { totalSent: rows.length, delivered: rows.length, failed: 0, pending: 0 },
        rows,
        filters: { channel: "all", status: "all", search: "" },
        pagination: {
            page: pageNumber,
            pageSize: 8,
            totalItems: rows.length ? 25 : 0,
            totalPages: rows.length ? 4 : 1,
        },
    };
}

const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    const requests = [];
    await page.route("http://localhost/admin/notifications**", (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: html }),
    );
    await page.route("http://localhost/api/admin/notifications?**", async (route) => {
        const url = new URL(route.request().url());
        requests.push(Object.fromEntries(url.searchParams.entries()));
        if (url.searchParams.get("search") === "error") {
            return route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ message: "No pudimos cargar las notificaciones." }),
            });
        }
        const rows =
            url.searchParams.get("search") === "sin resultados"
                ? []
                : url.searchParams.get("channel") === "SMS"
                  ? [smsNotification]
                  : url.searchParams.get("channel") === "Email"
                    ? [emailNotification]
                    : [notification];
        return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(responseData(Number(url.searchParams.get("page")) || 1, rows)),
        });
    });
    await page.route("http://localhost/api/admin/notifications/1", (route) =>
        route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                notification: {
                    id: 1,
                    eventType: "Recordatorio de cita",
                    channel: "WhatsApp",
                    recipientName: "Paciente de prueba",
                    maskedRecipient: "•••• 8332",
                    applicationStatus: "Aceptada por el proveedor",
                    providerStatus: "Entregado por Meta",
                    providerReference: "••••1234",
                    createdAt: "2026-10-30T15:00:00.000Z",
                    scheduledAt: "2026-10-30T14:59:00.000Z",
                    acceptedAt: "2026-10-30T15:00:00.000Z",
                    updatedAt: "2026-10-30T15:01:00.000Z",
                    attemptCount: 1,
                    failure: null,
                    appointment: {
                        id: 12,
                        status: "Confirmada",
                        startAt: "2026-10-31T12:00:00.000Z",
                        endAt: "2026-10-31T12:30:00.000Z",
                    },
                    events: [
                        {
                            type: "created",
                            label: "Notificación registrada",
                            occurredAt: "2026-10-30T14:59:00.000Z",
                            description: '<img src=x onerror="alert(1)">',
                        },
                    ],
                    eventHistoryNote: "Solo se muestran los datos registrados.",
                },
            }),
        }),
    );
    await page.route("http://localhost/api/admin/notifications/2", (route) =>
        route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                notification: {
                    id: 2,
                    eventType: "Recordatorio de cita",
                    channel: "SMS",
                    recipientName: "Paciente de prueba",
                    maskedRecipient: "â€¢â€¢â€¢ 8332",
                    applicationStatus: "Aceptada por el proveedor",
                    providerStatus: "Entregado por Inalambria",
                    providerReference: "â€¢â€¢â€¢â€¢5678",
                    createdAt: "2026-10-30T15:00:00.000Z",
                    scheduledAt: "2026-10-30T14:59:00.000Z",
                    acceptedAt: "2026-10-30T15:00:00.000Z",
                    updatedAt: "2026-10-30T15:01:00.000Z",
                    attemptCount: 1,
                    failure: null,
                    appointment: null,
                    events: [
                        {
                            type: "provider",
                            label: "Entregado por Inalambria",
                            occurredAt: "2026-10-30T15:01:00.000Z",
                            description: "Inalambria informó la entrega del SMS.",
                        },
                    ],
                    eventHistoryNote: "Solo se muestran los datos registrados.",
                },
            }),
        }),
    );
    await page.goto("http://localhost/admin/notifications");
    await page.addStyleTag({ content: dashboardStyles });
    await page.addStyleTag({ content: notificationsStyles });
    if (await page.locator('[data-notification-channel="Sistema"]').count()) {
        throw new Error("Audit activity must not appear as a message delivery channel.");
    }
    await page.addScriptTag({ content: notificationsScript });
    await page.waitForSelector("[data-notifications-results]:not([hidden])");

    const settingsLinks = page.locator(
        ".admin-notifications-heading > .admin-notifications-settings",
    );
    if ((await settingsLinks.count()) !== 1) {
        throw new Error("The notification dashboard should show one settings link.");
    }
    if ((await settingsLinks.getAttribute("href")) !== "/admin/notifications/settings") {
        throw new Error("The settings link should open the shared notification settings page.");
    }
    if (
        !(
            await page.locator('[data-notification-metric-description="delivered"]').innerText()
        ).includes("Meta")
    ) {
        throw new Error("All-channel metrics should explain provider delivery confirmations.");
    }
    if (
        (await page
            .locator(".admin-notifications-mobile-item .admin-notifications-channel-icon")
            .first()
            .locator("svg, img")
            .count()) !== 1
    ) {
        throw new Error("Mobile notification cards should use a real channel icon.");
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    const channelCell = page.locator(".admin-notifications-channel-cell").first();
    const channelIconGroup = channelCell.locator(".admin-notifications-channel-content");
    const channelCellBounds = await channelCell.boundingBox();
    const channelIconBounds = await channelIconGroup.boundingBox();
    if (
        Math.abs(
            channelIconBounds.x +
                channelIconBounds.width / 2 -
                channelCellBounds.x -
                channelCellBounds.width / 2,
        ) > 2
    ) {
        throw new Error("Channel icons and labels should be centered within their table column.");
    }
    await page.setViewportSize({ width: 375, height: 812 });

    await page.getByRole("button", { name: "Correo electrónico" }).click();
    await page.waitForTimeout(30);
    if (
        !(
            await page.locator('[data-notification-metric-description="totalSent"]').innerText()
        ).includes("Resend")
    ) {
        throw new Error("Email metrics should name Resend as their provider.");
    }
    if (
        !(
            await page.locator('[data-notification-metric-description="delivered"]').innerText()
        ).includes("no registra")
    ) {
        throw new Error(
            "Email metrics must not claim a delivery confirmation the integration lacks.",
        );
    }
    await page.getByRole("button", { name: /WhatsApp/ }).click();
    await page.waitForTimeout(30);
    if (
        !(
            await page.locator('[data-notification-metric-description="delivered"]').innerText()
        ).includes("Meta")
    ) {
        throw new Error("WhatsApp metrics should use Meta delivery information.");
    }

    if ((await page.locator("[data-notifications-mobile-list]").isVisible()) !== true) {
        throw new Error("The mobile notification list should be visible at phone width.");
    }
    if (
        (await page.locator("[data-notifications-table] th").allTextContents()).join("|") !==
        "Fecha|Canal|Destinatario|Tipo|Mensaje|Estado|Acciones"
    ) {
        throw new Error("The notification history should expose the expected columns.");
    }
    if ((await page.locator(".admin-notifications-message img").count()) !== 0) {
        throw new Error("Untrusted message preview text must not be rendered as HTML.");
    }
    if ((await page.getByText('<img src=x onerror="alert(1)">').count()) === 0) {
        throw new Error("The message preview should be displayed literally as text.");
    }
    if ((await page.getByText("Ver detalles").count()) === 0) {
        throw new Error("Notification detail actions should be available.");
    }
    if ((await page.locator("[data-notifications-table-wrap]").isVisible()) !== false) {
        throw new Error("The desktop table should be hidden on phones.");
    }

    const detailButton = page.getByRole("button", { name: "Ver detalles de la notificación #1" });
    await detailButton.click();
    const detailDialog = page.locator("[data-notification-detail-dialog]");
    await detailDialog.waitFor({ state: "visible" });
    const dialogBounds = await detailDialog.boundingBox();
    const viewport = page.viewportSize();
    if (Math.abs(dialogBounds.x + dialogBounds.width / 2 - viewport.width / 2) > 2) {
        throw new Error("The notification detail dialog should be centered on the screen.");
    }
    if ((await detailDialog.locator(".admin-notification-detail-close svg").count()) !== 1) {
        throw new Error("The close button should use the centered vector icon.");
    }
    const closeButtonBounds = await detailDialog
        .locator(".admin-notification-detail-close")
        .boundingBox();
    const closeIconBounds = await detailDialog
        .locator(".admin-notification-detail-close svg")
        .boundingBox();
    if (
        Math.abs(
            closeIconBounds.x +
                closeIconBounds.width / 2 -
                closeButtonBounds.x -
                closeButtonBounds.width / 2,
        ) > 1 ||
        Math.abs(
            closeIconBounds.y +
                closeIconBounds.height / 2 -
                closeButtonBounds.y -
                closeButtonBounds.height / 2,
        ) > 1
    ) {
        throw new Error("The close icon should be centered inside its button.");
    }
    const eventHeadingBounds = await detailDialog
        .locator("[data-notification-detail-events] li strong")
        .first()
        .boundingBox();
    const eventItemBounds = await detailDialog
        .locator("[data-notification-detail-events] li")
        .first()
        .boundingBox();
    if (eventHeadingBounds.x - eventItemBounds.x < 18) {
        throw new Error("Timeline event text should have space beside its marker.");
    }
    await page.getByText("Notificación registrada").waitFor();
    if ((await detailDialog.locator("img").count()) !== 0) {
        throw new Error("Notification event text must not be rendered as executable HTML.");
    }
    if ((await detailDialog.getByText('<img src=x onerror="alert(1)">').count()) !== 1) {
        throw new Error("Notification detail event text should render literally.");
    }
    if ((await detailDialog.getByText("••••1234").count()) !== 1) {
        throw new Error("The provider reference should be masked in the detail dialog.");
    }
    await page.keyboard.press("Escape");
    await detailDialog.waitFor({ state: "hidden" });
    if (!(await detailButton.evaluate((button) => button === document.activeElement))) {
        throw new Error("Closing the detail dialog should restore focus to its opening button.");
    }

    await page.getByRole("button", { name: /SMS/ }).click();
    await page.waitForTimeout(30);
    if (
        !(
            await page.locator('[data-notification-metric-description="delivered"]').innerText()
        ).includes("Inalambria")
    ) {
        throw new Error("SMS metrics should use Inalambria delivery information.");
    }
    await page
        .locator("[data-notifications-mobile-list] .admin-notifications-provider-status")
        .filter({ hasText: "Entregado por Inalambria" })
        .waitFor();
    const smsDetailButton = page.getByRole("button", {
        name: "Ver detalles de la notificación #2",
    });
    await smsDetailButton.click();
    await detailDialog.waitFor({ state: "visible" });
    await detailDialog.getByText("Entregado por Inalambria").first().waitFor();
    if ((await detailDialog.getByText(/Meta/).count()) !== 0) {
        throw new Error("SMS delivery details must name Inalambria, not Meta.");
    }
    await page.keyboard.press("Escape");
    await detailDialog.waitFor({ state: "hidden" });

    await page.setViewportSize({ width: 1440, height: 900 });
    await smsDetailButton.click();
    await detailDialog.waitFor({ state: "visible" });
    const desktopDialogBounds = await detailDialog.boundingBox();
    const desktopViewport = page.viewportSize();
    if (
        Math.abs(
            desktopDialogBounds.x + desktopDialogBounds.width / 2 - desktopViewport.width / 2,
        ) > 2
    ) {
        throw new Error("The notification detail dialog should be centered on desktop too.");
    }
    await page.keyboard.press("Escape");
    await detailDialog.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 375, height: 812 });

    await page.getByRole("button", { name: /WhatsApp/ }).click();
    await page.locator("[data-notification-search]").fill("Laura");
    await page.waitForTimeout(350);
    await page.locator("[data-notification-status]").selectOption("delivered");
    await page.locator("[data-notification-period]").selectOption("7");
    await page.waitForTimeout(100);
    const latestRequest = requests.at(-1);
    if (
        latestRequest.channel !== "WhatsApp" ||
        latestRequest.search !== "Laura" ||
        latestRequest.status !== "delivered" ||
        latestRequest.period !== "7" ||
        latestRequest.page !== "1"
    ) {
        throw new Error("Notification channel, search, status, and period filters must combine.");
    }

    await page.locator("[data-notifications-next]").click();
    await page.waitForTimeout(100);
    if (requests.at(-1).page !== "2") throw new Error("Next-page control should request page two.");
    if (
        requests.at(-1).channel !== "WhatsApp" ||
        requests.at(-1).search !== "Laura" ||
        requests.at(-1).status !== "delivered" ||
        requests.at(-1).period !== "7"
    ) {
        throw new Error("Pagination should preserve all active notification filters.");
    }

    await page.locator("[data-notification-period]").selectOption("custom");
    await page.locator("[data-notification-start-date]").fill("2026-10-01");
    await page.locator("[data-notification-end-date]").fill("2026-10-30");
    await page.locator("[data-notification-status]").selectOption("accepted");
    await page.waitForTimeout(100);
    const customRangeRequest = requests.at(-1);
    if (
        customRangeRequest.period !== "custom" ||
        customRangeRequest.startDate !== "2026-10-01" ||
        customRangeRequest.endDate !== "2026-10-30" ||
        customRangeRequest.status !== "accepted" ||
        customRangeRequest.page !== "1"
    ) {
        throw new Error("Custom dates and accepted status should be sent with the filters.");
    }
    await page.locator("[data-notifications-next]").click();
    await page.waitForTimeout(100);
    if (
        requests.at(-1).page !== "2" ||
        requests.at(-1).startDate !== "2026-10-01" ||
        requests.at(-1).endDate !== "2026-10-30"
    ) {
        throw new Error("Pagination should preserve the custom date range.");
    }

    await page.locator("[data-notification-search]").fill("sin resultados");
    await page.waitForTimeout(350);
    if ((await page.locator("[data-notifications-empty]").isVisible()) !== true) {
        throw new Error("An empty notification result should show its empty state.");
    }

    await page.locator("[data-notification-search]").fill("error");
    await page.waitForTimeout(350);
    if (!(await page.locator("[data-notifications-error]").isVisible())) {
        throw new Error("A failed notification request should show an accessible error state.");
    }

    for (const width of [320, 375, 430, 760, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(30);
        const dimensions = await page.evaluate(() => {
            const rectangles = (selector) =>
                [...document.querySelectorAll(selector)].map((element) => {
                    const { left, right, top, bottom } = element.getBoundingClientRect();
                    return { left, right, top, bottom };
                });
            const hasOverlap = (items) =>
                items.some((item, index) =>
                    items
                        .slice(index + 1)
                        .some(
                            (other) =>
                                item.left < other.right - 1 &&
                                item.right > other.left + 1 &&
                                item.top < other.bottom - 1 &&
                                item.bottom > other.top + 1,
                        ),
                );

            return {
                viewportWidth: document.documentElement.clientWidth,
                pageWidth: document.documentElement.scrollWidth,
                metricCardsOverlap: hasOverlap(rectangles(".admin-notification-metric")),
                channelTabsOverlap: hasOverlap(rectangles(".admin-notifications-channels button")),
                headingPartsOverlap: hasOverlap(
                    rectangles(
                        ".admin-notifications-title, .admin-notifications-heading > .admin-notifications-settings",
                    ),
                ),
            };
        });
        if (dimensions.pageWidth > dimensions.viewportWidth) {
            throw new Error(
                `Horizontal page overflow at ${width}px: ${JSON.stringify(dimensions)}.`,
            );
        }
        if (
            dimensions.metricCardsOverlap ||
            dimensions.channelTabsOverlap ||
            dimensions.headingPartsOverlap
        ) {
            throw new Error(
                `Notification layout overlaps at ${width}px: ${JSON.stringify(dimensions)}.`,
            );
        }

        if (width <= 430) {
            const settingsLink = await page
                .locator(".admin-notifications-heading > .admin-notifications-settings")
                .evaluate((element) => ({
                    width: element.getBoundingClientRect().width,
                    fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
                }));
            if (settingsLink.width >= width - 20 || settingsLink.fontSize > 13) {
                throw new Error(
                    `The mobile settings link is oversized at ${width}px: ${JSON.stringify(settingsLink)}.`,
                );
            }
        }
    }

    const accessibility = await new AxeBuilder({ page }).analyze();
    if (accessibility.violations.length) {
        throw new Error(
            `Accessibility violations: ${accessibility.violations.map((violation) => violation.id).join(", ")}`,
        );
    }

    await page.goto("http://localhost/admin/notifications?notificationId=1");
    await page.addScriptTag({ content: notificationsScript });
    await page.locator("[data-notification-detail-dialog]").waitFor({ state: "visible" });
    await page.locator("[data-notification-detail-content]").waitFor({ state: "visible" });
    if (
        !(await page.locator("[data-notification-detail-fields]").innerText()).includes("WhatsApp")
    ) {
        throw new Error("A dashboard notification link should open its matching detail.");
    }

    console.log(
        "PASS: notification details, filters, pagination, empty and error states, accessibility, and responsive widths.",
    );
} finally {
    await browser.close();
}
