import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const transactionLock = Symbol("update");
const transaction = { LOCK: { UPDATE: transactionLock } };
const databaseTransaction = jest.fn(async (callback) => callback(transaction));

jest.unstable_mockModule("../../config/database.js", () => ({
    default: { transaction: databaseTransaction },
}));
jest.unstable_mockModule("../../src/models/associations.js", () => ({}));
jest.unstable_mockModule("../../src/models/ChatbotFlow.js", () => ({
    default: { findAll: jest.fn(), findByPk: jest.fn(), create: jest.fn() },
}));
jest.unstable_mockModule("../../src/models/ChatbotFlowVersion.js", () => ({
    default: { findOne: jest.fn(), findByPk: jest.fn(), create: jest.fn() },
}));
jest.unstable_mockModule("../../src/models/WhatsAppChatbotRuntimeSetting.js", () => ({
    default: { findByPk: jest.fn() },
}));

const ChatbotFlow = (await import("../../src/models/ChatbotFlow.js")).default;
const ChatbotFlowVersion = (await import("../../src/models/ChatbotFlowVersion.js")).default;
const WhatsAppChatbotRuntimeSetting = (
    await import("../../src/models/WhatsAppChatbotRuntimeSetting.js")
).default;
const {
    getAdminChatbotFlows,
    getAdminChatbotFlow,
    saveAdminChatbotFlowDraft,
    publishAdminChatbotFlow,
    validateChatbotFlowInput,
} = await import("../../src/modules/admin/services/adminChatbotFlowService.js");

const validInput = {
    name: "Solicitud de cita",
    description: "Flujo de borrador",
    definition: {
        startStepId: "welcome",
        steps: [
            { id: "welcome", type: "message", text: "Bienvenido", nextStepId: "choice" },
            {
                id: "choice",
                type: "question",
                text: "¿Qué necesitas?",
                options: [{ label: "Agendar", nextStepId: "finish" }],
            },
            { id: "finish", type: "message", text: "Gracias" },
        ],
    },
};

function modelRecord(record) {
    return { ...record, get: () => ({ ...record }) };
}

describe("administrator chatbot flow draft service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        databaseTransaction.mockImplementation(async (callback) => callback(transaction));
    });

    test("normalizes valid message, question, options, and transitions", () => {
        expect(validateChatbotFlowInput(validInput)).toMatchObject({
            ...validInput,
            definition: {
                ...validInput.definition,
                steps: [
                    ...validInput.definition.steps.slice(0, 2),
                    { ...validInput.definition.steps[2], nextStepId: null },
                ],
            },
        });
    });

    test("rejects duplicate step identifiers and missing transition targets", () => {
        const duplicate = structuredClone(validInput);
        duplicate.definition.steps[1].id = "welcome";
        expect(() => validateChatbotFlowInput(duplicate)).toThrow("identificador único");

        const missingTarget = structuredClone(validInput);
        missingTarget.definition.steps[0].nextStepId = "missing";
        expect(() => validateChatbotFlowInput(missingTarget)).toThrow("paso inexistente");
    });

    test("rejects unsupported executable actions and invalid questions", () => {
        const unsupported = structuredClone(validInput);
        unsupported.definition.steps[0].action = "create_appointment";
        expect(() => validateChatbotFlowInput(unsupported)).toThrow("campos no admitidos");

        const noOptions = structuredClone(validInput);
        noOptions.definition.steps[1].options = [];
        expect(() => validateChatbotFlowInput(noOptions)).toThrow(
            "debe tener entre 1 y 10 opciones",
        );
    });

    test("creates a first draft version and attributes it to the administrator", async () => {
        ChatbotFlow.create.mockResolvedValue({ id: 12, update: jest.fn() });
        ChatbotFlowVersion.create.mockResolvedValue(
            modelRecord({ id: 22, flow_id: 12, version_number: 1, ...validInput, status: "Draft" }),
        );

        const saved = await saveAdminChatbotFlowDraft(7, null, validInput);

        expect(ChatbotFlow.create).toHaveBeenCalledWith({}, { transaction });
        expect(ChatbotFlowVersion.create).toHaveBeenCalledWith(
            expect.objectContaining({
                flow_id: 12,
                version_number: 1,
                created_by: 7,
                status: "Draft",
            }),
            { transaction },
        );
        expect(saved).toMatchObject({ id: 12, versionId: 22, version: 1, status: "Draft" });
        expect(WhatsAppChatbotRuntimeSetting.findByPk).not.toHaveBeenCalled();
    });

    test("saves edits as a new version instead of replacing history", async () => {
        const flow = { id: 12, update: jest.fn().mockResolvedValue(undefined) };
        ChatbotFlow.findByPk.mockResolvedValue(flow);
        ChatbotFlowVersion.findOne.mockResolvedValue({ version_number: 3 });
        ChatbotFlowVersion.create.mockResolvedValue(
            modelRecord({ id: 24, flow_id: 12, version_number: 4, ...validInput, status: "Draft" }),
        );

        const saved = await saveAdminChatbotFlowDraft(7, "12", validInput);

        expect(ChatbotFlowVersion.create).toHaveBeenCalledWith(
            expect.objectContaining({ flow_id: 12, version_number: 4, created_by: 7 }),
            { transaction },
        );
        expect(flow.update).toHaveBeenCalledWith(
            expect.objectContaining({ updated_at: expect.any(Date) }),
            { transaction },
        );
        expect(saved.version).toBe(4);
    });

    test("lists the latest persisted version and returns version history", async () => {
        WhatsAppChatbotRuntimeSetting.findByPk.mockResolvedValue({ active_flow_version_id: 24 });
        ChatbotFlow.findAll.mockResolvedValue([
            modelRecord({
                id: 12,
                versions: [{ id: 24, version_number: 4, ...validInput, status: "Published" }],
            }),
        ]);
        ChatbotFlow.findByPk.mockResolvedValue(
            modelRecord({
                id: 12,
                versions: [
                    { id: 24, version_number: 4, ...validInput, status: "Published" },
                    { id: 23, version_number: 3, ...validInput, status: "Draft" },
                ],
            }),
        );

        const list = await getAdminChatbotFlows();
        const detail = await getAdminChatbotFlow(12);

        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({
            id: 12,
            versionId: 24,
            version: 4,
            name: validInput.name,
            isActive: true,
        });
        expect(detail.versions.map((version) => version.version)).toEqual([4, 3]);
        expect(detail.versions[0].isActive).toBe(true);
    });

    test("publishes a valid draft and switches the active version in one transaction", async () => {
        const flow = { id: 12 };
        const draft = {
            id: 22,
            flow_id: 12,
            version_number: 2,
            ...validInput,
            status: "Draft",
            update: jest.fn(async (values) => Object.assign(draft, values)),
        };
        const previousPublishedVersion = {
            id: 20,
            status: "Published",
            update: jest.fn(async (values) => Object.assign(previousPublishedVersion, values)),
        };
        const runtimeSetting = {
            active_flow_version_id: 20,
            update: jest.fn(async (values) => Object.assign(runtimeSetting, values)),
        };
        ChatbotFlow.findByPk.mockResolvedValue(flow);
        ChatbotFlowVersion.findOne.mockResolvedValue(draft);
        ChatbotFlowVersion.findByPk.mockResolvedValue(previousPublishedVersion);
        WhatsAppChatbotRuntimeSetting.findByPk.mockResolvedValue(runtimeSetting);

        const published = await publishAdminChatbotFlow(7, "12", "22");

        expect(ChatbotFlow.findByPk).toHaveBeenCalledWith(12, {
            transaction,
            lock: transactionLock,
        });
        expect(ChatbotFlowVersion.findOne).toHaveBeenCalledWith({
            where: { id: 22, flow_id: 12 },
            transaction,
            lock: transactionLock,
        });
        expect(previousPublishedVersion.update).toHaveBeenCalledWith(
            { status: "Archived" },
            { transaction },
        );
        expect(draft.update).toHaveBeenCalledWith({ status: "Published" }, { transaction });
        expect(runtimeSetting.update).toHaveBeenCalledWith(
            { active_flow_version_id: 22 },
            { transaction },
        );
        expect(published).toMatchObject({
            id: 12,
            versionId: 22,
            status: "Published",
            isActive: true,
        });
    });

    test("does not publish a version that is not a draft", async () => {
        ChatbotFlow.findByPk.mockResolvedValue({ id: 12 });
        ChatbotFlowVersion.findOne.mockResolvedValue({ id: 22, status: "Published" });

        await expect(publishAdminChatbotFlow(7, 12, 22)).rejects.toMatchObject({
            statusCode: 409,
        });
        expect(WhatsAppChatbotRuntimeSetting.findByPk).not.toHaveBeenCalled();
    });

    test("keeps the current version active when runtime settings are unavailable", async () => {
        const draft = {
            id: 22,
            flow_id: 12,
            ...validInput,
            status: "Draft",
            update: jest.fn(),
        };
        ChatbotFlow.findByPk.mockResolvedValue({ id: 12 });
        ChatbotFlowVersion.findOne.mockResolvedValue(draft);
        WhatsAppChatbotRuntimeSetting.findByPk.mockResolvedValue(null);

        await expect(publishAdminChatbotFlow(7, 12, 22)).rejects.toMatchObject({
            statusCode: 503,
        });
        expect(draft.update).not.toHaveBeenCalled();
        expect(ChatbotFlowVersion.findByPk).not.toHaveBeenCalled();
    });

    test("invalid configuration is rejected before starting a transaction", async () => {
        await expect(
            saveAdminChatbotFlowDraft(7, null, { ...validInput, definition: {} }),
        ).rejects.toMatchObject({
            statusCode: 400,
        });
        expect(databaseTransaction).not.toHaveBeenCalled();
    });
});
