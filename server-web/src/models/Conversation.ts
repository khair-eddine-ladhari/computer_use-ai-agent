
import mongoose, { Schema, Document } from "mongoose";

// ==========================================
// MESSAGE INTERFACE
// ==========================================

export interface IMessage {
  role: "user" | "agent";
  text: string;
  timestamp: number;
}

// ==========================================
// CONVERSATION INTERFACE
// ==========================================

export interface IConversation extends Document {
  ownerId?: string;
  sessionId: string;
  messages: IMessage[];
  createdAt: Date;
  updatedAt: Date;
}

// ==========================================
// MESSAGE SCHEMA
// ==========================================

const MessageSchema = new Schema<IMessage>(
  {
    role: {
      type: String,
      enum: ["user", "agent"],
      required: true,
    },

    text: {
      type: String,
      required: true,
    },

    timestamp: {
      type: Number,
      required: true,
    },
  },
  {
    _id: false,
  }
);

// ==========================================
// CONVERSATION SCHEMA
// ==========================================

const ConversationSchema =
  new Schema<IConversation>(
    {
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

      messages: {
        type: [MessageSchema],
        default: [],
      },
    },
    {
      timestamps: true,
    }
  );

// User-specific conversation queries
ConversationSchema.index({
  ownerId: 1,
  sessionId: 1,
});

export default mongoose.model<IConversation>(
  "Conversation",
  ConversationSchema
);
