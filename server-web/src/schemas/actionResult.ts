
import { z } from "zod";
import { desktopSchema } from "./agent";

// ==========================================
// ACTION RESULT VALIDATION
// ==========================================

export const actionResultSchema = z.strictObject({
  result: z.enum([
    "success",
    "failed",
  ]),

  message: z
    .string()
    .max(2000)
    .optional(),

  desktop: desktopSchema
    .refine(
      (desktop) =>
        JSON.stringify(desktop).length <= 4000,
      {
        message: "Desktop snapshot is too large",
      }
    )
    .nullable()
    .optional(),
});

export type ActionResult =
  z.infer<typeof actionResultSchema>;
