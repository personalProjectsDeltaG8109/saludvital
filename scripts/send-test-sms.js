import "dotenv/config";
import { getInalambriaSmsJobStatus, sendSms } from "../src/modules/patient/services/smsService.js";
import { isTestRecipientAllowed } from "../src/modules/patient/services/notificationTestRecipientPolicy.js";

// Read the destination from the command line instead of hard-coding a phone number.
const recipient = process.argv[2];

if (process.env.NODE_ENV === "production") {
    console.error("Test messages are disabled in production.");
    process.exitCode = 1;
} else if (!recipient) {
    console.error("Usage: node scripts/send-test-sms.js +573001234567");
    process.exitCode = 1;
} else if (!isTestRecipientAllowed(recipient)) {
    console.error(
        "El destinatario no está autorizado. Agrégalo a NOTIFICATION_TEST_RECIPIENTS para hacer pruebas.",
    );
    process.exitCode = 1;
} else {
    try {
        const result = await sendSms({
            to: recipient,
            body: "SaludVital: este es un mensaje de prueba.",
        });

        console.log(`Inalambria Express accepted the SMS. Job ID: ${result.id}`);
        console.log(`Provider response: ${result.status}`);

        try {
            const jobStatus = await getInalambriaSmsJobStatus(result.id);
            console.log(`Provider job status: ${jobStatus.jobStatus}`);
            if (jobStatus.deliveryStatus) {
                console.log(`SMS delivery status: ${jobStatus.deliveryStatus}`);
            } else {
                console.log("SMS delivery is not confirmed yet.");
            }
        } catch {
            // A job lookup can be temporarily unavailable after the send was accepted.
            console.log("SMS delivery status is not available yet.");
        }
    } catch (error) {
        // Show the error without printing credentials or configuration values.
        console.error(`SMS could not be sent: ${error.message}`);
        process.exitCode = 1;
    }
}
