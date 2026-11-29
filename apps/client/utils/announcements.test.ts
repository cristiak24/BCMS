import test from 'node:test';
import assert from 'node:assert/strict';
import { announcementsPath, progressLabel, receiptLabel, signatureLabel, splitLinks, targetLabel } from './announcements';

test('each role has its announcements page', () => {
  assert.equal(announcementsPath('parent'), '/announcements');
  assert.equal(announcementsPath('player'), '/announcements');
  assert.equal(announcementsPath('coach'), '/coach/announcements');
  assert.equal(announcementsPath('admin'), '/admin/announcements');
  assert.equal(announcementsPath('accountant'), '/admin/announcements');
  assert.equal(announcementsPath('staff'), '/admin/announcements');
});

test('signature and target', () => {
  assert.equal(signatureLabel({ signedAs: 'club', author: { id: 1, name: 'Mihai' }, mine: false }), 'Clubul');
  assert.equal(signatureLabel({ signedAs: 'coach', author: { id: 2, name: 'Ana Pop' }, mine: false }), 'Ana Pop');
  assert.equal(signatureLabel({ signedAs: 'coach', author: null, mine: false }), 'Clubul', 'a deleted author signs as the club');
  assert.equal(signatureLabel({ signedAs: 'coach', author: { id: 2, name: 'Ana' }, mine: true }), 'Tu');
  assert.equal(targetLabel({ scope: 'club', audience: 'everyone', teams: [] }), 'tot clubul');
  assert.equal(targetLabel({ scope: 'teams', audience: 'parents', teams: [{ id: 1, name: 'U14' }, { id: 2, name: 'U16' }] }), 'U14, U16 · doar părinți');
  assert.equal(targetLabel({ scope: 'club', audience: 'staff', teams: [] }), 'tot clubul · doar staff');
});

test('links in plain text, without the sentence punctuation', () => {
  assert.deepEqual(splitLinks('Vezi https://frb.ro/u14. Mulțumim'), [
    { text: 'Vezi ' },
    { text: 'https://frb.ro/u14', url: 'https://frb.ro/u14' },
    { text: '. Mulțumim' },
  ]);
  assert.deepEqual(splitLinks('fără linkuri'), [{ text: 'fără linkuri' }]);
  assert.deepEqual(splitLinks('javascript:alert(1)'), [{ text: 'javascript:alert(1)' }], 'only http(s)');
});

test('receipt labels', () => {
  assert.equal(receiptLabel('confirmed', true), 'Confirmat');
  assert.equal(receiptLabel('confirmed', false), 'Citit');
  assert.equal(receiptLabel('opened', true), 'Deschis, neconfirmat');
  assert.equal(receiptLabel('no_account', true), 'Fără cont');
  assert.equal(progressLabel({ confirmed: 15, total: 19 }, true), 'confirmat pentru 15 din 19');
  assert.equal(progressLabel(null, true), '');
});
