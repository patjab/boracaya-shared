// @vitest-environment jsdom
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StageFormRenderer } from './StageFormRenderer';
import type { StageFormValues } from './StageFormRenderer';
import type { StageFormRendererMessages } from './formMessages';
import type { StageElement, StageQuestion } from './stages';

/**
 * `fieldErrors` (cdk#2826): a consumer marks a question with a reason the
 * server gave for it (e.g. `ANSWER_REQUIRED` naming the question key). A key
 * that names a shown question marks it invalid and links the text through
 * aria-describedby; any other key is ignored; no prop renders as before.
 */

const messages: StageFormRendererMessages = {
  yesOptionLabel: 'Yes',
  noOptionLabel: 'No',
  listSeparatorHint: 'Separate entries with commas',
  addEntryActionLabel: 'Add another',
  requiredIndicator: '*',
  requiredFieldLabel: 'Required field',
  requiredSubFieldMessage: 'Needed for this entry',
  formatRemoveEntryActionLabel: ({ fieldLabel, entryNumber }) => `Remove ${fieldLabel} ${entryNumber}`,
  wizard: {
    backActionLabel: 'Back',
    nextActionLabel: 'Next',
    formatStepCount: ({ stepNumber, stepCount }) => `Step ${stepNumber} of ${stepCount}`,
  },
};

const elements: StageElement[] = [
  { id: 'welcome', kind: 'display', text: 'Welcome' },
  { key: 'email', label: 'Email', type: 'text', required: true },
  { key: 'notes', label: 'Notes', type: 'multiline' },
  { key: 'count', label: 'Count', type: 'number', sameRow: true },
  { key: 'arrival', label: 'Arrival', type: 'date', sameRow: true },
  { key: 'size', label: 'Size', type: 'select', options: ['S', 'M'], required: true },
  { key: 'vegan', label: 'Vegan', type: 'boolean' },
  { key: 'names', label: 'Names', type: 'list' },
  {
    key: 'companions', label: 'Companions', type: 'repeatingGroup',
    subFields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'allergies', label: 'Allergies', type: 'text' },
    ],
  },
  { key: 'secret', label: 'Secret', type: 'text', adminOnly: true },
  // Hidden: `vegan` is true in `values`.
  { key: 'meatChoice', label: 'Meat choice', type: 'text', revealWhen: { key: 'vegan', equals: false } },
];
const values: StageFormValues = { size: 'M', vegan: true, names: ['a', 'b'], companions: [{ allergies: 'nuts' }] };

const renderForm = (
  fieldErrors?: Record<string, string>,
  presentation?: 'flat' | 'stepped',
  els: StageElement[] = elements,
) => render(
  <StageFormRenderer elements={els} values={values} onChange={() => undefined} messages={messages}
    presentation={presentation} fieldErrors={fieldErrors} footer={<button type="button">Send</button>} />,
);

afterEach(cleanup);

const invalid = (el: Element) => el.getAttribute('aria-invalid') === 'true';
/** The text of the elements aria-describedby names (jsdom has no accessible-description API). */
const description = (el: Element): string => (el.getAttribute('aria-describedby') ?? '')
  .split(/\s+/).filter(Boolean)
  .map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
const input = (label: RegExp, selector = 'input') => screen.getByLabelText(label, { selector });
/** The rendered DOM with React's useId values renumbered by first appearance, so
 *  two renders in one test process compare equal when only the counter moved. */
const dom = (container: HTMLElement): string => {
  const seen = new Map<string, string>();
  return container.innerHTML.replace(/_r_[0-9a-z]+_/g, (id) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size}`);
    return seen.get(id) as string;
  });
};

describe('StageFormRenderer fieldErrors (cdk#2826)', () => {
  it.each([
    ['text', 'email', () => input(/^Email/)],
    ['multiline', 'notes', () => input(/^Notes/, 'textarea')],
    ['number', 'count', () => input(/^Count/)],
    ['date', 'arrival', () => input(/^Arrival/)],
    ['list', 'names', () => input(/^Names/)],
    ['select', 'size', () => screen.getByRole('combobox')],
    ['boolean', 'vegan', () => screen.getByRole('group', { name: /^Vegan/ })],
    ['repeating group', 'companions', () => screen.getByRole('group', { name: /^Companions/ })],
  ])('a %s question named by a key is marked, with the text linked', (_type, key, target) => {
    renderForm({ [key]: 'Check this answer.' });
    expect(invalid(target())).toBe(true);
    expect(description(target())).toBe('Check this answer.');
    expect(screen.getAllByText('Check this answer.')).toHaveLength(1);
  });

  it('marks only the named question', () => {
    renderForm({ email: 'Email needs an answer.' });
    expect(invalid(input(/^Email/))).toBe(true);
    for (const other of [input(/^Notes/, 'textarea'), input(/^Count/), input(/^Arrival/), input(/^Names/),
      screen.getByRole('combobox'), screen.getByRole('group', { name: /^Vegan/ }),
      screen.getByRole('group', { name: /^Companions/ })]) {
      expect(invalid(other)).toBe(false);
    }
    // The list keeps its hint when it is not the one marked.
    expect(description(input(/^Names/))).toBe('Separate entries with commas');
  });

  it('marks several questions at once', () => {
    renderForm({ email: 'Email needs an answer.', size: 'Check your answer to Size.' });
    expect(description(input(/^Email/))).toBe('Email needs an answer.');
    expect(description(screen.getByRole('combobox'))).toBe('Check your answer to Size.');
  });

  it('an empty text still marks the question, with nothing to link', () => {
    renderForm({ email: '' });
    expect(invalid(input(/^Email/))).toBe(true);
    expect(input(/^Email/).getAttribute('aria-describedby')).toBeNull();
  });

  it('ignores keys that name no shown question, and non-string values', () => {
    const { container: plain } = renderForm();
    const before = dom(plain);
    cleanup();
    const { container } = renderForm({
      nope: 'Unknown.', welcome: 'Display block.', secret: 'Admin only.', name: 'Sub-field.',
      meatChoice: 'Hidden by revealWhen.',
      // A consumer that passes an unchecked value (e.g. straight from a body).
      email: 5 as unknown as string,
    });
    expect(dom(container)).toBe(before);
    for (const text of ['Unknown.', 'Display block.', 'Admin only.', 'Sub-field.', 'Hidden by revealWhen.', '5']) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(invalid(input(/^Email/))).toBe(false);
  });

  it('a key inherited from Object.prototype is not a field error', () => {
    const els: StageElement[] = [{ key: 'constructor', label: 'Odd key', type: 'text' } as StageQuestion];
    const { container: plain } = renderForm(undefined, 'flat', els);
    const before = dom(plain);
    cleanup();
    const { container } = renderForm({}, 'flat', els);
    expect(dom(container)).toBe(before);
    expect(invalid(input(/^Odd key/))).toBe(false);
  });

  it('a string entry the map only inherits from its prototype is not a field error', () => {
    const { container: plain } = renderForm();
    const before = dom(plain);
    cleanup();
    const inherited = Object.create({ email: 'Inherited.' }) as Record<string, string>;
    const { container } = renderForm(inherited);
    expect(dom(container)).toBe(before);
    expect(screen.queryByText('Inherited.')).toBeNull();
    expect(invalid(input(/^Email/))).toBe(false);
  });

  it.each(['flat', 'stepped'] as const)(
    'no prop, an empty map and unknown keys render the same DOM (%s)',
    (presentation) => {
      const { container: absent } = renderForm(undefined, presentation);
      const html = dom(absent);
      cleanup();
      expect(dom(renderForm({}, presentation).container)).toBe(html);
      cleanup();
      expect(dom(renderForm({ nope: 'x' }, presentation).container)).toBe(html);
    },
  );

  it('the shore#704 sub-field mark inside a group is unchanged by a group-level key', () => {
    renderForm({ companions: 'Check the guests.' });
    const name = input(/^Name(?!s)/);
    expect(invalid(name)).toBe(true);
    expect(description(name)).toBe('Needed for this entry');
    expect(description(screen.getByRole('group', { name: /^Companions/ }))).toBe('Check the guests.');
  });

  it('stepped: the marked question shows its text on its own step', () => {
    renderForm({ welcome: 'ignored', email: 'Email needs an answer.' }, 'stepped',
      elements.filter((el) => 'key' in el && (el.key === 'email' || el.key === 'notes')));
    expect(invalid(input(/^Email/))).toBe(true);
    expect(description(input(/^Email/))).toBe('Email needs an answer.');
  });
});
