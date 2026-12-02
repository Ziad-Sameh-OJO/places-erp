import { z } from "zod";
import { CHECKLIST_REPEATS } from "@places/domain";
import { Id } from "./common.ts";

/** Client 2/12 · «Checklist» on «مهامي النهارده»: a person's own list, private to them. */
export const ChecklistInput = z.object({
  name: z.string().trim().min(1, "اكتب اسم الليستة").max(80),
  repeat: z.enum(CHECKLIST_REPEATS),
});
export type ChecklistInput = z.infer<typeof ChecklistInput>;

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "الساعة مش صحيحة");

/** A tick (✓), or a count towards a target («200 مكالمة»); an optional time shown next to it. */
export const ChecklistItemInput = z.object({
  text: z.string().trim().min(1, "اكتب البند").max(200),
  kind: z.enum(["tick", "count"]),
  target: z.number().int().min(1).max(1_000_000).nullish(),
  time: Time.nullish(),
}).refine((i) => i.kind === "tick" || !!i.target, { message: "العدد لازم يبقى له هدف", path: ["target"] });
export type ChecklistItemInput = z.infer<typeof ChecklistItemInput>;

/** This period's state of an item: the tick, or how far the count got. */
export const ChecklistMarkInput = z.object({
  done: z.boolean().optional(),
  count: z.number().int().min(0).max(1_000_000).optional(),
});
export type ChecklistMarkInput = z.infer<typeof ChecklistMarkInput>;

/** The new order: every id of the list (or of the person's lists), first to last. */
export const ChecklistOrderInput = z.object({ ids: z.array(Id).min(1).max(200) });
export type ChecklistOrderInput = z.infer<typeof ChecklistOrderInput>;

export interface ChecklistItemView {
  id: string;
  text: string;
  kind: "tick" | "count";
  target: number | null;
  time: string | null;
  done: boolean;
  count: number;
}

/** One past period of a list («اللي فات»): how many items were finished, and each count's result. */
export interface ChecklistPastPeriod {
  period: string;
  done: number;
  total: number;
  counts: Array<{ text: string; count: number; target: number }>;
}

export interface ChecklistView {
  id: string;
  name: string;
  repeat: (typeof CHECKLIST_REPEATS)[number];
  period: string;
  items: ChecklistItemView[];
  progress: { done: number; total: number; percent: number };
  history: ChecklistPastPeriod[];
}
