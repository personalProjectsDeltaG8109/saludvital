export function normalizeColombianMobile(value) {
    if (typeof value !== "string") return null;

    const digits = value.replaceAll(/\D/g, "");
    const nationalNumber =
        digits.length === 12 && digits.startsWith("57") ? digits.slice(2) : digits;
    if (!/^3\d{9}$/.test(nationalNumber)) return null;

    return `+57${nationalNumber}`;
}

export function isSmsNotificationDestinationVerified(patient, destination = null) {
    const verifiedProfilePhone = normalizeColombianMobile(patient?.phone);
    const smsDestination = normalizeColombianMobile(
        destination ?? patient?.notification_phone ?? patient?.phone,
    );

    return Boolean(
        patient?.phone_verified_at &&
        verifiedProfilePhone &&
        smsDestination === verifiedProfilePhone,
    );
}
