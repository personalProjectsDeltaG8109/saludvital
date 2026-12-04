import database from "../../config/database.js";
import { DataTypes } from "sequelize";

const PatientPhoneVerification = database.define(
    "PatientPhoneVerification",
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
        phone: {
            type: DataTypes.STRING(20),
            allowNull: false,
        },
        code_hash: {
            type: DataTypes.STRING(64),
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
        send_status: {
            type: DataTypes.ENUM("Pending", "Accepted", "Unknown", "Rejected"),
            allowNull: false,
            defaultValue: "Pending",
        },
        verified_at: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        invalidated_at: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        created_at: {
            type: DataTypes.DATE,
            allowNull: false,
        },
    },
    {
        tableName: "patient_phone_verifications",
        freezeTableName: true,
        timestamps: false,
    },
);

export default PatientPhoneVerification;
