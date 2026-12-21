import type { QrPayloadEncoder } from "../../qr-engine/src/index.ts";
import type {
  WorkflowDefinition,
  WorkflowRecord,
} from "../../types/src/index.ts";
import type { WorkflowPersistence } from "./persistence.ts";

export interface WorkflowImportSource {
  load(): Promise<Record<string, unknown>[]>;
}

export interface WorkflowImportMapper<TData> {
  map(source: Record<string, unknown>, definition: WorkflowDefinition): TData;
}

export interface WorkflowImportValidator {
  validate(
    record: WorkflowRecord,
    definition: WorkflowDefinition,
  ): {
    valid: boolean;
    issues: Array<{
      field: string;
      code: string;
      message: string;
    }>;
  };
}

export interface WorkflowImportResult {
  records: WorkflowRecord[];
  qrPayloads: string[];
}

export interface WorkflowImportServiceOptions {
  persistence: WorkflowPersistence;
  qrEncoder: QrPayloadEncoder;
}

export class WorkflowImportService {
  constructor(private readonly options: WorkflowImportServiceOptions) {}

  async import<TData>(
    source: WorkflowImportSource,
    definition: WorkflowDefinition,
    mapper: WorkflowImportMapper<TData>,
    validator: WorkflowImportValidator,
    createRecord: (data: TData) => WorkflowRecord,
  ): Promise<WorkflowImportResult> {
    const rows = await source.load();
    const records: WorkflowRecord[] = [];
    const qrPayloads: string[] = [];
    const firstRows = new Map<string, number>();

    for (const [index, row] of rows.entries()) {
      const mapped = mapper.map(row, definition);
      const record = createRecord(mapped);
      const validation = validator.validate(record, definition);

      if (!validation.valid) {
        const details = validation.issues
          .map((issue) => `${issue.field}: ${issue.message}`)
          .join("; ");

        throw new Error(`Workflow import validation failed: ${details}`);
      }

      // Validate the complete batch before persisting, using the record identity.
      const identity = JSON.stringify([record.workflowId, record.workflowVersion, record.recordId]);
      const firstRow = firstRows.get(identity);
      if (firstRow !== undefined) {
        throw new Error(`Workflow import validation failed: duplicate record ID "${record.recordId}" on row ${index + 1} (first on row ${firstRow}).`);
      }
      firstRows.set(identity, index + 1);

      records.push(record);
      qrPayloads.push(
        this.options.qrEncoder.encode({
          version: record.workflowVersion,
          workflowId: record.workflowId,
          recordId: record.recordId,
        }),
      );
    }

    for (const record of records) await this.options.persistence.records.save(record);
    return { records, qrPayloads };
  }
}
