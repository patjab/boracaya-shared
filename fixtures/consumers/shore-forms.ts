import {
  StageFormRenderer,
  type StageFormRendererMessages,
  type StageFormRendererProps,
} from 'boracaya-shared/forms';

export const messages: StageFormRendererMessages = {
  yesOptionLabel: 'Sí',
  noOptionLabel: 'No',
  listSeparatorHint: 'Separa las entradas con comas',
  addEntryActionLabel: 'Añadir otra',
  requiredIndicator: '*',
  requiredFieldLabel: 'Obligatorio',
  formatRemoveEntryActionLabel: ({ fieldLabel, entryNumber }) =>
    `Quitar ${fieldLabel}, entrada ${entryNumber}`,
  wizard: {
    backActionLabel: 'Atrás',
    nextActionLabel: 'Siguiente',
    formatStepCount: ({ stepNumber, stepCount }) => `${stepNumber} de ${stepCount}`,
  },
};

/** The reason per question key the form shows inline (14.3), keyed as a refusal's `field`. */
export const fieldErrors: StageFormRendererProps['fieldErrors'] = {
  companions: 'Escribe el nombre de cada acompañante',
};

export const shoreFormSurface = { StageFormRenderer, messages, fieldErrors };
