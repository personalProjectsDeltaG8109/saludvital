import database from "../../config/database.js";
import { DataTypes } from "sequelize";

// Define WhatsApp identity verifications using the existing MySQL table.
const WhatsAppVerification = database.define(
    "WhatsAppVerification",
    {
        id: {
            type: DataTypes.INTEGER.UNSIGNED,
            primaryKey: true,
            autoIncrement: true,
            allowNull: false,
        },
        patient_id: {
            type: DataTypes.INTEGER.UNSIGNED,
            allowNull: false,
        },
        conversation_id: {
            type: DataTypes.INTEGER.UNSIGNED,
            allowNull: true,
        },
        provider_account_id: {
            type: DataTypes.STRING(100),
            allowNull: true,
        },
        wa_contact_id: {
            type: DataTypes.STRING(32),
            allowNull: true,
        },
        channel: {
            type: DataTypes.ENUM("Email", "SMS"),
            allowNull: true,
        },
        destination_hash: {
            type: DataTypes.STRING(64),
            allowNull: true,
        },
        code_hash: {
            type: DataTypes.STRING(255),
            allowNull: false,
        },
        expires_at: {
            type: DataTypes.DATE,
            allowNull: false,
        },
        attempt_count: {
            type: DataTypes.INTEGER.UNSIGNED,
            allowNull: false,
            defaultValue: 0,
        },
        verified_at: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        invalidated_at: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        send_status: {
            type: DataTypes.ENUM("Pending", "Accepted", "Unknown", "Rejected"),
            allowNull: false,
            defaultValue: "Accepted",
        },
        provider_message_id: {
            type: DataTypes.STRING(191),
            allowNull: true,
        },
        created_at: {
            type: DataTypes.DATE,
            allowNull: false,
        },
    },
    {
        // Map the model to the existing table without creating or altering it.
        tableName: "whatsapp_verifications",
        freezeTableName: true,
        timestamps: false,
    },
);

export default WhatsAppVerification;
