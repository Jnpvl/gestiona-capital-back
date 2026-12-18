import { z } from "zod";
import { ASSIGNABLE_FORM_KEYS, FORM_KEYS, type FormKey } from "../shared/forms";

export const formKeySchema = z.enum(FORM_KEYS as [FormKey, ...FormKey[]], {
  message: "Formulario no válido",
});

const evaluationYearSchema = z.coerce
  .number()
  .int("Año de evaluación no válido")
  .min(2000, "Año de evaluación no válido")
  .max(2100, "Año de evaluación no válido");

export const createFormAssignmentSchema = z.object({
  formKeys: z
    .array(
      z.enum(ASSIGNABLE_FORM_KEYS as [FormKey, ...FormKey[]], {
        message: "Formulario no válido o no asignable",
      }),
    )
    .min(1, "Selecciona al menos un formulario")
    .transform((keys) => Array.from(new Set(keys))),
  modes: z
    .record(z.string(), z.enum(["admin_applied", "self"], { message: "Modo no válido" }))
    .optional(),
  /** Censo o muestra representativa (solo aplica si se asigna Guía III). */
  guia3SamplingMode: z.enum(["census", "sample"], { message: "Modo de muestreo no válido" }).optional(),
  evaluationYear: evaluationYearSchema.optional(),
  dueAt: z.coerce.date().optional().nullable(),
});

/** Query ?year=2026 para dashboard / formularios por año de evaluación. */
export function parseEvaluationYearQuery(raw: unknown): number | undefined {
  if (raw == null || raw === "") return undefined;
  const parsed = evaluationYearSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** Query ?sampleOnly=true|1|yes — exportar solo la muestra Guía III. */
export function parseSampleOnlyQuery(raw: unknown): boolean {
  if (raw == null || raw === "") return false;
  const value = String(Array.isArray(raw) ? raw[0] : raw).trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

export const formModeSchema = z.object({
  mode: z.enum(["admin_applied", "self"], { message: "Modo no válido" }),
});

export const studentFormSaveSchema = z.object({
  answers: z.record(z.string(), z.unknown()).default({}),
  finalize: z.boolean().optional().default(false),
});
