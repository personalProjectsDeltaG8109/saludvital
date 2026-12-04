import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import {
    down,
    up,
} from "../../database/migrations/20261204120000-secure-whatsapp-identity-verification.js";

describe("secure WhatsApp identity verification migration", () => {
    let queryInterface;
    let Sequelize;

    beforeEach(() => {
        queryInterface = {
            addColumn: jest.fn().mockResolvedValue(undefined),
            addIndex: jest.fn().mockResolvedValue(undefined),
            createTable: jest.fn().mockResolvedValue(undefined),
            dropTable: jest.fn().mockResolvedValue(undefined),
            removeColumn: jest.fn().mockResolvedValue(undefined),
            removeIndex: jest.fn().mockResolvedValue(undefined),
        };
        Sequelize = {
            DATE: "DATETIME",
            ENUM: (...values) => ({ type: "ENUM", values }),
            INTEGER: Object.assign(() => "INTEGER", { UNSIGNED: "INTEGER UNSIGNED" }),
            STRING: (length) => `VARCHAR(${length})`,
        };
    });

    test("adds verified-phone state and stores phone verification challenges", async () => {
        await up(queryInterface, Sequelize);

        expect(queryInterface.addColumn).toHaveBeenCalledWith(
            "patients",
            "phone_verified_at",
            expect.objectContaining({ allowNull: true }),
        );
        const [, columns] = queryInterface.createTable.mock.calls.find(
            ([table]) => table === "patient_phone_verifications",
        );
        expect(columns.patient_id.references).toEqual({ model: "patients", key: "id" });
        expect(columns.phone.allowNull).toBe(false);
        expect(columns.code_hash.type).toBe("VARCHAR(64)");
        expect(columns.attempt_count.defaultValue).toBe(0);
        expect(columns.verified_at.allowNull).toBe(true);
    });

    test("binds WhatsApp verification challenges to a conversation, account, contact and channel", async () => {
        await up(queryInterface, Sequelize);

        const addedColumns = queryInterface.addColumn.mock.calls
            .filter(([table]) => table === "whatsapp_verifications")
            .map(([, column]) => column);
        expect(addedColumns).toEqual([
            "conversation_id",
            "provider_account_id",
            "wa_contact_id",
            "channel",
            "destination_hash",
            "send_status",
            "provider_message_id",
        ]);
        expect(queryInterface.addIndex).toHaveBeenCalledWith(
            "whatsapp_verifications",
            ["conversation_id", "created_at"],
            { name: "whatsapp_verifications_conversation_created_idx" },
        );
    });

    test("reverts only the schema introduced by this migration", async () => {
        await down(queryInterface);

        expect(queryInterface.dropTable).toHaveBeenCalledWith("patient_phone_verifications");
        expect(queryInterface.removeColumn).toHaveBeenCalledWith("patients", "phone_verified_at");
        expect(queryInterface.removeColumn).toHaveBeenCalledWith(
            "whatsapp_verifications",
            "conversation_id",
        );
    });
});
