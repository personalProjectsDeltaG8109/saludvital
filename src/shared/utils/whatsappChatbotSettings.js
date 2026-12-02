export function isWhatsAppChatbotEnabled() {
    return process.env.WHATSAPP_CHATBOT_ENABLED?.trim().toLowerCase() === "true";
}
