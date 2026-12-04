/** @type {import('sequelize-cli').Migration} */
export async function up(queryInterface, Sequelize) {
    await queryInterface.addColumn("patients", "phone_verified_at", {
        type: Sequelize.DATE,
        allowNull: true,
        after: "phone",
    });

    await queryInterface.createTable("patient_phone_verifications", {
        id: {
            type: Sequelize.INTEGER.UNSIGNED,
            primaryKey: true,
            autoIncrement: true,
            allowNull: false,
        },
        patient_id: {
            type: Sequelize.INTEGER.UNSIGNED,
            allowNull: false,
            references: { model: "patients", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "RESTRICT",
        },
        phone: { type: Sequelize.STRING(20), allowNull: false },
        code_hash: { type: Sequelize.STRING(64), allowNull: false },
        expires_at: { type: Sequelize.DATE, allowNull: false },
        attempt_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        send_status: {
            type: Sequelize.ENUM("Pending", "Accepted", "Unknown", "Rejected"),
            allowNull: false,
            defaultValue: "Pending",
        },
        verified_at: { type: Sequelize.DATE, allowNull: true },
        invalidated_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("patient_phone_verifications", ["patient_id", "created_at"], {
        name: "patient_phone_verifications_patient_created_idx",
    });
    await queryInterface.addIndex("patient_phone_verifications", ["expires_at"], {
        name: "patient_phone_verifications_expires_at_idx",
    });

    await queryInterface.addColumn("whatsapp_verifications", "conversation_id", {
        type: Sequelize.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "whatsapp_conversations", key: "id" },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
    });
    await queryInterface.addColumn("whatsapp_verifications", "provider_account_id", {
        type: Sequelize.STRING(100),
        allowNull: true,
    });
    await queryInterface.addColumn("whatsapp_verifications", "wa_contact_id", {
        type: Sequelize.STRING(32),
        allowNull: true,
    });
    await queryInterface.addColumn("whatsapp_verifications", "channel", {
        type: Sequelize.ENUM("Email", "SMS"),
        allowNull: true,
    });
    await queryInterface.addColumn("whatsapp_verifications", "destination_hash", {
        type: Sequelize.STRING(64),
        allowNull: true,
    });
    await queryInterface.addColumn("whatsapp_verifications", "send_status", {
        type: Sequelize.ENUM("Pending", "Accepted", "Unknown", "Rejected"),
        allowNull: false,
        defaultValue: "Accepted",
    });
    await queryInterface.addColumn("whatsapp_verifications", "provider_message_id", {
        type: Sequelize.STRING(191),
        allowNull: true,
    });
    await queryInterface.addIndex("whatsapp_verifications", ["conversation_id", "created_at"], {
        name: "whatsapp_verifications_conversation_created_idx",
    });
}

export async function down(queryInterface) {
    await queryInterface.removeIndex(
        "whatsapp_verifications",
        "whatsapp_verifications_conversation_created_idx",
    );
    await queryInterface.removeColumn("whatsapp_verifications", "provider_message_id");
    await queryInterface.removeColumn("whatsapp_verifications", "send_status");
    await queryInterface.removeColumn("whatsapp_verifications", "destination_hash");
    await queryInterface.removeColumn("whatsapp_verifications", "channel");
    await queryInterface.removeColumn("whatsapp_verifications", "wa_contact_id");
    await queryInterface.removeColumn("whatsapp_verifications", "provider_account_id");
    await queryInterface.removeColumn("whatsapp_verifications", "conversation_id");
    await queryInterface.dropTable("patient_phone_verifications");
    await queryInterface.removeColumn("patients", "phone_verified_at");
}
