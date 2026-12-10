import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_CONTACT_PURPOSES, publicContactDraft, publicContactLabel } from '../../src/lib/publicContact.js';

const sample = { firmName: 'Sample company', publicationStatus: 'sample' };
const approved = (email) => ({ email, approvedForPublic: true });
const published = (publicContacts) => ({ firmName: 'Published company', publicationStatus: 'published', publicContacts });

test('sample lists support three example email drafts without an actual recipient', () => {
  const samples = PUBLIC_CONTACT_PURPOSES.map((purpose) => publicContactDraft({
    ...sample,
    publicContacts: { [purpose]: approved('contact@example.com') },
  }, purpose, 'en'));
  assert.equal(samples.length, 3);
  assert.equal(new Set(samples.map(({ subject }) => subject)).size, 3);
  assert.equal(new Set(samples.map(({ body }) => body)).size, 3);
  assert.ok(samples.every((draft) => draft.href === null));
  assert.match(publicContactDraft(sample, 'internship', 'ar').subject, /تدريب/);
  assert.match(publicContactLabel('job', 'ar'), /وظيفة/);
});

test('local previews and unapproved purposes do not get contact links', () => {
  const company = published({
    business: approved('partnerships@example.com'),
    internship: { email: 'people@example.com', approvedForPublic: false },
    job: { email: 'jobs@example.com', approvedForPublic: 'true' },
  });
  assert.equal(publicContactDraft(company, 'internship', 'en'), null);
  assert.equal(publicContactDraft(company, 'job', 'en'), null);
  assert.equal(publicContactDraft({ ...company, publicationStatus: 'local-preview' }, 'business', 'en'), null);
  assert.equal(publicContactDraft({ ...company, publicationStatus: undefined }, 'business', 'en'), null);
  assert.equal(publicContactDraft(company, '__proto__', 'en'), null);
  assert.equal(publicContactDraft(published(Object.create({ business: approved('private@example.com') })), 'business', 'en'), null);
});

test('approved address opens one purpose-specific encoded draft with no extra headers', () => {
  const draft = publicContactDraft({
    ...published({ business: approved('partnerships+town@example.com') }),
    firmName: 'Company & Co\r\nBcc: hidden@example.com',
  }, 'business', 'en');
  const [recipient, query] = draft.href.split('?');
  assert.equal(recipient, 'mailto:partnerships%2Btown@example.com');
  const params = new URLSearchParams(query);
  assert.deepEqual([...params.keys()], ['subject', 'body']);
  assert.equal(params.get('subject'), draft.subject);
  assert.equal(params.get('body'), draft.body.replace(/\n/g, '\r\n'));
  assert.doesNotMatch(draft.subject, /[\r\n]/);
});

test('unsafe, multiple, malformed, or non-email recipients are rejected', () => {
  for (const input of ['https://example.com', 'some@example.com?bcc=no@example.com', 'some@example.com,other@example.com',
    'some@example.com\n', 'some@example.com\r\nBcc: x@example.com', 'some@-example.com', 'some@example..com', 'some@example']) {
    assert.equal(publicContactDraft(published({ job: approved(input) }), 'job', 'en'), null, input);
  }
});
