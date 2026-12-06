import * as React from 'react';
import type { RepeatingGroupEntry, StageElement, StagePresentation, StageQuestion } from './stages';
import type { StageFormRendererMessages } from './formMessages';
/**
 * The ONE schema-driven stage-form renderer (cdk#961/#962/#976): Shore renders
 * the guest's real form with it, and Valet's stage editor embeds the same
 * component as its live preview — one implementation, so the preview cannot
 * drift from the guest experience (the #961 drift-killer decision). Since
 * cdk#976 a stage is an ordered mix of two element kinds: questions (asked and
 * saved) and display blocks (shown, not asked — values arrive server-resolved
 * via `resolved`). Data fetching/submission stay with the consumers. MUI is a
 * peer dependency, and only APIs stable across v6, v7 and v9 are used here: native
 * input attributes go through TextField `slotProps` (v9 removed `inputProps` /
 * `InputLabelProps`), and layout styles go through `sx` (v9 removed the system
 * props such as `alignItems` on Stack/Box/Typography/Grid) — shore#592.
 */
/** Legacy name for a question element (pre-#976 consumers). */
export type RendererField = StageQuestion;
export type StageFormValue = string | number | boolean | string[] | RepeatingGroupEntry[];
export type StageFormValues = Record<string, StageFormValue>;
/**
 * Renders a stage definition's guest-visible elements as controlled inputs and
 * read-only display blocks. adminOnly questions are filtered here (cdk#529) so
 * no consumer can forget. `elements` is the post-#976 ordered mix; `fields` is
 * the legacy questions-only alias and keeps pre-#976 consumers rendering
 * identically. Consecutive questions marked `sameRow` share a responsive row
 * (cdk#976). `resolved` carries server-resolved display-block values keyed by
 * block id (the guest GET `defaults` map; the Valet preview passes samples).
 */
export interface StageFormRendererProps {
    /** The ordered stage elements (cdk#976). The legacy `fields` prop is
     *  retired with the stored shape (cdk#2132). */
    elements?: ReadonlyArray<StageElement>;
    values: StageFormValues;
    onChange: (key: string, value: StageFormValue) => void;
    resolved?: Readonly<StageFormValues>;
    /** cdk#1010: 'stepped' walks the same ordered rows one screen at a time
     *  through the shared WizardShell (display-block rows become interstitial
     *  screens; a sameRow group stays one screen). Absent/'flat' renders the
     *  whole form — byte-identical to the pre-#1010 output. */
    presentation?: StagePresentation;
    /** The consumer's submit control: rendered AFTER the form in flat mode,
     *  and in Next's place on the final stepped screen — so submission stays
     *  with the consumer in both presentations. */
    footer?: React.ReactNode;
    /** All renderer-owned UI copy. Stage-authored labels/options stay in the schema. */
    messages: StageFormRendererMessages;
    /** cdk#2826: the consumer's reason per question key (e.g. a refusal's
     *  `field` mapped to copy). A key naming a shown question marks it invalid
     *  (aria-invalid) and shows the text, linked by aria-describedby; an empty
     *  text marks it without one. Any other key (unknown, a display block, an
     *  adminOnly or hidden question, a sub-field) is ignored. Absent, the form
     *  renders exactly as without it. */
    fieldErrors?: Readonly<Record<string, string>>;
}
export declare const StageFormRenderer: ({ elements, values, onChange, resolved, presentation, footer, messages, fieldErrors, }: StageFormRendererProps) => React.ReactElement;
