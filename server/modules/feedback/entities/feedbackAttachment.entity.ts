// modules/feedback/entities/feedbackAttachment.entity.ts
// Optional files uploaded with an external feedback submission: screenshots
// from the public form, screenshots or documents from the WhatsApp widgets —
// same Cloudinary pattern as TestCaseAttachment / BugAttachment.
import { EntitySchema } from "typeorm";

export interface FeedbackAttachment {
  id: string;
  feedbackId: string;
  url: string;
  publicId: string;
  // Null on public-form screenshots, which are always images.
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  createdAt: Date;
  feedback?: unknown;
}

const FeedbackAttachment = new EntitySchema<FeedbackAttachment>({
  name: "FeedbackAttachment",
  tableName: "feedback_attachments",
  columns: {
    id: {
      type: "uuid",
      primary: true,
      generated: "uuid",
    },
    feedbackId: {
      name: "feedback_id",
      type: "uuid",
    },
    url: {
      type: "varchar",
      length: 500,
    },
    // Required for deletion and Cloudinary transformations.
    publicId: {
      name: "public_id",
      type: "varchar",
      length: 255,
    },
    fileName: {
      name: "file_name",
      type: "varchar",
      length: 255,
      nullable: true,
    },
    mimeType: {
      name: "mime_type",
      type: "varchar",
      length: 100,
      nullable: true,
    },
    fileSizeBytes: {
      name: "file_size_bytes",
      type: "integer",
      nullable: true,
    },
    createdAt: {
      name: "created_at",
      type: "timestamptz",
      createDate: true,
    },
  },
  relations: {
    feedback: {
      type: "many-to-one",
      target: "Feedback",
      joinColumn: { name: "feedback_id" },
      onDelete: "CASCADE",
    },
  },
  indices: [{ name: "idx_feedback_attachments_feedback", columns: ["feedbackId"] }],
});

export { FeedbackAttachment };
