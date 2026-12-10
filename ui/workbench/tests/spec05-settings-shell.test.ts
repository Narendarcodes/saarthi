// t12 Settings shell (spec05 AC5.16): sections and General rows are contributions, ordered, replaceable by id;
// Admin-only sections are hidden from a Reviewer. The browser mirror folds a write answer into its namespace only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {listGeneralItems, registerGeneralItem, registerSection, visibleSections} from '../src/settings/registry.ts';
import {foldView} from '../src/settings/mirror.ts';

test('AC5.16 nav and General rows are projections of registrations, in order', () => {
  registerSection({id: 'models', order: 10, label: 'Models', adminOnly: true, render: () => null});
  registerSection({id: 'general', order: 0, label: 'General', render: () => null});
  registerSection({id: 'general', order: 0, label: 'General', render: () => null});
  registerGeneralItem({id: 'font-size', order: 11, render: () => null});
  registerGeneralItem({id: 'appearance', order: 10, render: () => null});
  registerGeneralItem({id: 'transcript-view', order: 12, render: () => null});
  assert.deepEqual(visibleSections(true).map(s => s.id), ['general', 'models']);
  assert.deepEqual(visibleSections(false).map(s => s.id), ['general']);
  assert.deepEqual(listGeneralItems().map(g => g.id), ['appearance', 'font-size', 'transcript-view']);
});

test('AC5.12 a write answer replaces only its own namespace in the mirror', () => {
  const v = (ns: string, rev: number) => ({namespace: ns, base: {}, user: {}, value: {}, revision: rev, writable: true, schema: {}});
  const doc = {theme: v('theme', 1), ask: v('ask', 4)};
  const next = foldView(doc, v('theme', 2))!;
  assert.equal(next.theme.revision, 2);
  assert.equal(next.ask, doc.ask);
  assert.equal(foldView(null, v('theme', 2)), null);
});
