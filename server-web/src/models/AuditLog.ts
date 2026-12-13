
import mongoose, { Schema, Document } from "mongoose";

// ==========================================
// ACTION LIFECYCLE
// ==========================================

export type AuditResult =
  | "pending"
  | "executing"
  | "success"
  | "failed"
  | "blocked";

export interface IAuditLog extends Document {
  ownerId?: string;
  sessionId: string;
  taskId?: string;
  batchNumber: number;

  tool: string;
  args: Record<string, unknown>;

  result: AuditResult;

  // Human approval
  requiresApproval: boolean;
  approved: boolean;

  // Execution tracking
  executionStartedAt?: Date;
  executionFinishedAt?: Date;

  message?: string;
  timestamp: number;

  // Execution evidence
  desktopAfter?: Record<string, unknown>;

  // Verification
  verificationStatus?:
    | "verified"
    | "failed"
    | "unknown";

  verificationMessage?: string;
}

// ==========================================
// AUDIT LOG SCHEMA
// ==========================================

const AuditLogSchema = new Schema<IAuditLog>({
  // Resource ownership
  ownerId: {
    type: String,
    immutable: true,
    index: true,
  },

  sessionId: {
    type: String,
    required: true,
    index: true,
  },

  taskId: {
    type: String,
    index: true,
  },

  batchNumber: {
    type: Number,
    default: 0,
    min: 0,
  },

  tool: {
    type: String,
    required: true,
  },

  args: {
    type: Schema.Types.Mixed,
    default: {},
  },

  // ==========================================
  // ACTION STATUS
  // ==========================================

  result: {
    type: String,
    enum: [
      "pending",
      "executing",
      "success",
      "failed",
      "blocked",
    ],
    default: "pending",
    index: true,
  },

  // ==========================================
  // HUMAN APPROVAL
  // ==========================================

  requiresApproval: {
    type: Boolean,
    default: false,
  },

  approved: {
    type: Boolean,
    default: false,
  },

  // ==========================================
  // EXECUTION TRACKING
  // ==========================================

  executionStartedAt: {
    type: Date,
    default: undefined,
  },

  executionFinishedAt: {
    type: Date,
    default: undefined,
  },

  message: {
    type: String,
  },

  timestamp: {
    type: Number,
    required: true,
  },

  // ==========================================
  // EXECUTION EVIDENCE
  // ==========================================

  desktopAfter: {
    type: Schema.Types.Mixed,
  },

  // ==========================================
  // VERIFICATION
  // ==========================================

  verificationStatus: {
    type: String,
    enum: ["verified", "failed", "unknown"],
    default: undefined,
  },

  verificationMessage: {
    type: String,
    maxlength: 500,
  },
});

// Optimize batch verification and pending actions
AuditLogSchema.index({
  taskId: 1,
  batchNumber: 1,
  result: 1,
});

// User-specific activity queries
AuditLogSchema.index({
  ownerId: 1,
  sessionId: 1,
});

export default mongoose.model<IAuditLog>(
  "AuditLog",
  AuditLogSchema
);
