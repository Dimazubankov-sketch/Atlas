import { z } from "zod";
import { mapNodeId } from "./map";
const axis = z.number().min(-2).max(2);
export const sceneSchema = z.object({
  tracks: z
    .array(
      z.object({
        ids: z.array(mapNodeId).min(1).max(2000),
        seconds: z.number().min(0.4).max(600),
        points: z
          .array(z.tuple([axis, axis, axis]))
          .min(2)
          .max(256),
      }),
    )
    .max(100),
  camera: z
    .object({
      yaw: z.number().min(-7).max(7),
      pitch: z.number().min(-1.51).max(1.51),
      zoom: z.number().min(0.33).max(9),
      focus: mapNodeId.optional(),
    })
    .optional(),
});
export type Scene = z.infer<typeof sceneSchema>;
const note = z.object({
  id: z.string().regex(/^atlas:file\/[0-9a-f-]{36}$/),
  title: z.string().trim().min(1).max(120),
  text: z.string().max(60000),
  links: z.array(mapNodeId).max(999),
});
export type Note = z.infer<typeof note>;
export const bookSchema = z
  .object({
    version: z.number().int().nonnegative(),
    notes: z.array(note).max(1000),
    scenes: z.object({
      book: sceneSchema.optional(),
      files: sceneSchema.optional(),
      architecture: sceneSchema.optional(),
    }),
  })
  .refine((b) => {
    const ids = new Set(b.notes.map((n) => n.id));
    return (
      ids.size === b.notes.length &&
      b.notes.every((n) => n.links.every((id) => id !== n.id && ids.has(id))) &&
      new TextEncoder().encode(JSON.stringify(b)).length < 900000
    );
  });
export type Book = z.infer<typeof bookSchema>;
export const blank: Book = { version: 0, notes: [], scenes: {} };
export const materialsSchema = z
  .object({
    guide: z.string().max(30000),
    files: z
      .array(
        z.object({
          name: z
            .string()
            .min(1)
            .max(120)
            .regex(/^[^/\\\x00-\x1f]+$/),
          data: z
            .string()
            .max(800000)
            .regex(/^[A-Za-z0-9+/]*={0,2}$/)
            .refine((s) => s.length % 4 === 0),
        }),
      )
      .max(16),
  })
  .refine((v) => v.files.reduce((n, f) => n + f.data.length, 0) <= 800000);
export type Materials = z.infer<typeof materialsSchema>;
