import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { SecurityApplication, SecurityError, emptyAccount, securityRouter } from '../dist/security.js';

class MemoryStore {
  accounts = new Map(); directory = new Map();
  async read(owner) { return structuredClone(this.accounts.get(owner) ?? emptyAccount()); }
  async write(changes) {
    if (changes.some(c => (this.accounts.get(c.owner)?.rev ?? 0) !== c.before.rev)) {
      const e = new Error('conflict'); e.name = 'TransactionCanceledException'; throw e;
    }
    for (const c of changes) this.accounts.set(c.owner, structuredClone({ ...c.after, rev: c.before.rev + 1 }));
  }
  async register(email, owner) { this.directory.set(email, owner); }
  async resolve(email) { return this.directory.get(email); }
  async forget(email) { this.directory.delete(email); }
}
const reorderMaps = value => Array.isArray(value) ? value.map(reorderMaps) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, reorderMaps(v)])) : value;
const granted = { wellnessData: true, saveSummaries: true, sharing: true, contactNotifications: true };
const payload = () => ({ requestId: 'request-1', destination: { id: 'recipient-1', name: 'Recipient Demo', email: 'b@example.test', relationship: 'Friend' },
  content: ['Source: synthetic demo records from demo watch · Synthetic demo week · Monday–Sunday · not live measurements.', 'Steps: 1, 2, 3, 4, 5, 6, 7 steps (Mon–Sun); daily average 4 steps.'] });
async function fixture() {
  const store = new MemoryStore(), service = new SecurityApplication(store);
  for (const owner of ['a', 'b', 'c']) await service.register(owner, `${owner}@example.test`);
  await service.preferences('a', granted);
  return { store, service };
}
test('authorized create → sender history → recipient read → revoke; unrelated account denied', async () => {
  const { service } = await fixture(); const share = await service.createShare('a', payload());
  assert.equal((await service.snapshot('a')).outgoing[0].id, share.id);
  assert.deepEqual((await service.snapshot('b')).incoming[0].content, payload().content);
  assert.deepEqual((await service.snapshot('b')).incoming[0].destination, payload().destination);
  assert.equal((await service.snapshot('c')).incoming.length, 0);
  await assert.rejects(service.revoke('c', share.id), e => e.code === 'NOT_FOUND');
  await service.preferences('a', { ...granted, sharing: false });
  assert.equal((await service.snapshot('b')).incoming.length, 1);
  await service.revoke('a', share.id);
  await service.revoke('a', share.id);
  assert.equal((await service.snapshot('b')).incoming.length, 0);
});
test('server requires both consents; withdrawal races cannot authorize new writes', async () => {
  const { service } = await fixture();
  for (const key of ['sharing', 'wellnessData']) {
    await service.preferences('a', { ...granted, [key]: false });
    await assert.rejects(service.createShare('a', payload()), e => e.code === 'CONSENT_REQUIRED');
  }
  assert.equal((await service.snapshot('b')).incoming.length, 0);
});
test('a consent withdrawal between read and commit wins over an obsolete create', async () => {
  const { service, store } = await fixture();
  const write = store.write.bind(store);
  let intercept = true;
  store.write = async changes => {
    if (intercept && changes.length === 2) {
      intercept = false;
      const current = await store.read('a');
      store.accounts.set('a', { ...current, rev: current.rev + 1, preferences: { ...current.preferences, sharing: false } });
    }
    await write(changes);
  };
  await assert.rejects(service.createShare('a', payload()), e => e.code === 'CONSENT_REQUIRED');
  assert.equal((await service.snapshot('a')).outgoing.length, 0);
  assert.equal((await service.snapshot('b')).incoming.length, 0);
});
test('duplicate concurrent creates are idempotent; changed content/destination conflicts', async () => {
  const { service } = await fixture();
  const shares = await Promise.all([service.createShare('a', payload()), service.createShare('a', payload())]);
  assert.equal(shares[0].id, shares[1].id);
  assert.equal((await service.snapshot('a')).outgoing.length, 1);
  const changed = payload(); changed.destination.name = 'Someone else';
  await assert.rejects(service.createShare('a', changed), e => e.code === 'CONFLICT');
  const changedContent = payload(); changedContent.content[1] = 'Sleep: 1, 2, 3, 4, 5, 6, 7 hours (Mon–Sun); daily average 4.0 hours.';
  await assert.rejects(service.createShare('a', changedContent), e => e.code === 'CONFLICT');
});
test('DynamoDB map ordering cannot turn an identical retry into a conflict', async () => {
  const { service, store } = await fixture();
  const share = await service.createShare('a', payload());
  store.accounts.set('a', reorderMaps(await store.read('a')));
  await service.preferences('a', { ...granted, sharing: false });
  assert.equal((await service.createShare('a', payload())).id, share.id);
  const contact = { id: 'same-contact', name: 'Demo', relationship: 'Friend', email: 'friend@example.test' };
  await service.contact('a', contact);
  store.accounts.set('a', reorderMaps(await store.read('a')));
  assert.equal((await service.contact('a', contact)).id, contact.id);
});
test('arbitrary content and missing destinations fail closed', async () => {
  const { service } = await fixture();
  await assert.rejects(service.createShare('a', { ...payload(), destination: undefined }), e => e.code === 'INVALID_DESTINATION');
  await assert.rejects(service.createShare('a', { ...payload(), content: ['full conversation'] }), e => e.code === 'INVALID_CONTENT');
});
const scenarioSource = (title = 'Gaps: no steps Thursday-Friday, no sleep Saturday') =>
  `Source: synthetic sample scenario "${title}" from demo watch · Monday–Sunday · not live measurements.`;
const scenarioPayload = (content, requestId = 'scenario-1') => ({ ...payload(), requestId, content });
const gapSteps = 'Steps: 8000, 6000, 7000, —, —, 9000, 5000 steps (Mon–Sun); daily average over 5 of 7 days 7000 steps.';
const gapSleep = 'Sleep: 7, 6.5, 8, 7.5, 6, —, 7.2 hours (Mon–Sun); daily average over 6 of 7 days 7.0 hours.';
const fullHeart = 'Resting heart rate: 60, 61, 62, 63, 64, 65, 66 bpm (Mon–Sun); daily average 63.0 bpm.';
test('sample scenario shares with missing days are accepted; the demo week still is', async () => {
  const { service } = await fixture();
  const scenario = [scenarioSource(), gapSteps, gapSleep, fullHeart];
  const share = await service.createShare('a', scenarioPayload(scenario));
  assert.deepEqual((await service.snapshot('b')).incoming.find(s => s.id === share.id).content, scenario);
  await service.createShare('a', scenarioPayload([scenarioSource('No watch connected'), fullHeart], 'scenario-2'));
  await service.createShare('a', payload());
  assert.equal((await service.snapshot('a')).outgoing.length, 3);
});
test('sample scenario content with a wrong average, no records, an unknown title or an injected line fails closed', async () => {
  const { service } = await fixture();
  const rejected = {
    'wrong average': [scenarioSource(), gapSteps.replace('7000 steps.', '5000 steps.')],
    'average over all 7 days': [scenarioSource(), 'Steps: 8000, 6000, 7000, —, —, 9000, 5000 steps (Mon–Sun); daily average 5000 steps.'],
    'wrong day count': [scenarioSource(), gapSteps.replace('over 5 of 7', 'over 6 of 7')],
    'coverage when nothing is missing': [scenarioSource(), 'Steps: 1, 2, 3, 4, 5, 6, 7 steps (Mon–Sun); daily average over 7 of 7 days 4 steps.'],
    'every day missing': [scenarioSource(), 'Steps: —, —, —, —, —, —, — steps (Mon–Sun); daily average — steps.'],
    'every day missing with a zero average': [scenarioSource(), 'Steps: —, —, —, —, —, —, — steps (Mon–Sun); daily average over 0 of 7 days 0 steps.'],
    'six slots': [scenarioSource(), 'Steps: 1, 2, 3, —, 5, 6 steps (Mon–Sun); daily average over 5 of 7 days 3 steps.'],
    'unknown title': [scenarioSource('Anything I like'), gapSteps],
    'quote in title': [scenarioSource('No watch" connected'), gapSteps],
    'newline in title': [scenarioSource('No watch connected\nSteps: 1'), gapSteps],
    'newline after source': [`${scenarioSource()}\nfull conversation`, gapSteps],
    'missing day in the demo week': [payload().content[0], gapSteps],
    'duplicate metric': [scenarioSource(), gapSteps, gapSteps],
    'mismatched unit': [scenarioSource(), gapSteps.replace('7000 steps.', '7000 bpm.')],
  };
  for (const [name, content] of Object.entries(rejected)) {
    await assert.rejects(service.createShare('a', scenarioPayload(content, name)), e => e.code === 'INVALID_CONTENT', name);
  }
  assert.equal((await service.snapshot('b')).incoming.length, 0);
});
test('the relay scenario title allowlist matches the wellness sample fixtures', async () => {
  const { readFile } = await import('node:fs/promises');
  const { SAMPLE_SCENARIO_TITLES } = await import('../dist/security.js');
  const samples = JSON.parse(await readFile(new URL('../../../packages/fixtures/wellness/samples.json', import.meta.url), 'utf8'));
  assert.deepEqual([...SAMPLE_SCENARIO_TITLES].sort(), samples.scenarios.map(s => s.title).sort());
});
test('contacts confer no alert eligibility; explicit recipient opt-in and both consents required', async () => {
  const { service } = await fixture();
  await service.contact('a', { id: 'contact-1', name: 'Recipient', relationship: 'Friend', email: 'b@example.test' });
  await service.preferences('b', granted);
  const alert = { requestId: 'alert-1', email: 'b@example.test', message: 'Synthetic check-in.' };
  await assert.rejects(service.alert('a', alert), e => e.code === 'ALERT_PERMISSION_REQUIRED');
  await service.alertPermission('b', { email: 'a@example.test', allowed: true });
  await service.alert('a', alert); await service.alert('a', alert);
  assert.equal((await service.snapshot('b')).alerts.length, 1);
  await assert.rejects(service.alert('a', { ...alert, message: 'Changed' }), e => e.code === 'CONFLICT');
  await service.alertPermission('b', { email: 'a@example.test', allowed: false });
  await assert.rejects(service.alert('a', { ...alert, requestId: 'new-alert' }), e => e.code === 'ALERT_PERMISSION_REQUIRED');
});
test('selected category deletion preserves contacts and existing snapshots; deletion blocks reads and cleans linked data', async () => {
  const { service, store } = await fixture();
  await service.contact('a', { id: 'contact-1', name: 'Demo', relationship: 'Friend', email: 'friend@example.test' });
  const categories = [{ id: 'weekly-summary', label: 'Summary', weekLabel: 'Synthetic', content: ['Fictional example'] }, { id: 'wellness-records', label: 'Records', weekLabel: 'Synthetic', content: ['Fictional daily records'] }];
  await service.saved('a', { categories }); await service.createShare('a', payload());
  await service.saved('a', { categories: ['wellness-records'] }, true);
  const before = await service.snapshot('a');
  assert.equal(before.saved.length, 1); assert.equal(before.contacts.length, 1); assert.equal(before.outgoing.length, 1);
  await service.deleteData('a');
  await assert.rejects(service.snapshot('a'), e => e.code === 'ACCOUNT_DELETING');
  assert.equal((await service.snapshot('b')).incoming.length, 0);
  assert.equal(await store.resolve('a@example.test'), undefined);
  await service.deleteData('a'); // retry after a lost response is safe
});
test('HTTP auth, expired sessions, owner isolation and operation reconciliation', async t => {
  const { service } = await fixture();
  const app = express(); app.use(express.json());
  app.use('/api/security', securityRouter(service, async token => {
    if (!['a','b','c'].includes(token)) throw new SecurityError('AUTH_REQUIRED', 401);
    return { owner: token, email: `${token}@example.test` };
  }, async () => {}, () => {}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/security`;
  const call = (token, path, method = 'GET', body) => fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type':'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await call('', '/snapshot')).status, 401);
  assert.equal((await call('expired', '/snapshot')).status, 401);
  assert.equal((await call('a', '/account', 'DELETE')).status, 409);
  assert.equal((await service.store.read('a')).status, 'active');
  assert.equal((await call('a', '/shares', 'POST', payload())).status, 200);
  assert.ok((await (await call('a', '/shares/status/request-1')).json()).share);
  assert.equal((await (await call('c', '/shares/status/request-1')).json()).share, null);
  const share = (await service.snapshot('a')).outgoing[0];
  assert.equal((await call('b', `/shares/${share.id}`, 'DELETE')).status, 404);
  await service.contact('a', { id: 'private-contact', name: 'Friend', relationship: 'Friend', email: 'friend@example.test' });
  assert.equal((await call('', '/contacts/private-contact', 'DELETE')).status, 401);
  assert.equal((await call('b', '/contacts/private-contact', 'DELETE')).status, 200);
  assert.equal((await service.snapshot('a')).contacts.length, 1);
  assert.equal((await call('a', '/contacts/private-contact', 'DELETE')).status, 200);
  assert.equal((await service.snapshot('a')).contacts.length, 0);
});


test('trusted contacts require email; old contacts remain readable and can gain an email', async () => {
  const { service, store } = await fixture();
  await assert.rejects(service.contact('a', { id: 'missing', name: 'Friend', relationship: 'Friend' }), e => e.code === 'INVALID_EMAIL');
  const old = await store.read('a'); old.contacts.push({ id: 'legacy', name: 'Old friend', relationship: 'Friend' });
  store.accounts.set('a', old);
  assert.equal((await service.snapshot('a')).contacts[0].email, undefined);
  await service.contactEmailAddress('a', 'legacy', { email: ' FRIEND@example.test ' });
  assert.equal((await service.snapshot('a')).contacts[0].email, 'friend@example.test');
  await assert.rejects(service.contactEmailAddress('b', 'legacy', { email: 'friend@example.test' }), e => e.code === 'NOT_FOUND');
  await assert.rejects(service.contactEmailAddress('a', 'legacy', { email: 'bad\r\nBcc: victim@example.test' }), e => e.code === 'INVALID_EMAIL');
});

const emailInput = () => ({ requestId: 'email-1', email: 'outside@example.test', subject: 'Checking in', message: 'Hello friend' });
async function emailFixture(send) {
  const { store } = await fixture();
  const service = new SecurityApplication(store, { send });
  await service.contact('a', { id: 'friend', name: 'Outside friend', relationship: 'Friend', email: 'outside@example.test' });
  return { service, store };
}

test('direct email uses owned contact, needs no recipient account, and sends once on concurrent retry', async () => {
  const calls = [];
  const { service } = await emailFixture(async input => { calls.push(input); return 'ses-message-1'; });
  await Promise.allSettled([service.emailContact('a', 'friend', emailInput()), service.emailContact('a', 'friend', emailInput())]);
  assert.deepEqual(await service.emailContact('a', 'friend', emailInput()), { status: 'accepted', messageId: 'ses-message-1' });
  assert.deepEqual(calls, [{ to: 'outside@example.test', replyTo: 'a@example.test', subject: 'Checking in', message: 'Hello friend' }]);
  await assert.rejects(service.emailContact('a', 'friend', { ...emailInput(), message: 'Changed' }), e => e.code === 'CONFLICT');
  await assert.rejects(service.emailContact('b', 'friend', emailInput()), e => e.code === 'NOT_FOUND');
  await assert.rejects(service.emailContact('a', 'friend', { ...emailInput(), email: 'attacker@example.test' }), e => e.code === 'CONTACT_CHANGED');
  await assert.rejects(service.emailContact('a', 'friend', { ...emailInput(), requestId: 'email-2' }), e => e.code === 'EMAIL_RATE_LIMIT');
});

test('uncertain email send never becomes success and retries never send a second copy', async () => {
  let calls = 0;
  const { service } = await emailFixture(async () => { calls++; throw new Error('connection lost'); });
  await assert.rejects(service.emailContact('a', 'friend', emailInput()), e => e.code === 'EMAIL_OUTCOME_UNKNOWN');
  await assert.rejects(service.emailContact('a', 'friend', emailInput()), e => e.code === 'EMAIL_OUTCOME_UNKNOWN');
  assert.equal(calls, 1);
});

test('unconfigured mail, invalid subject and provider rejection report honest outcomes', async () => {
  const { service: plain } = await fixture();
  await assert.rejects(plain.emailContact('a', 'friend', emailInput()), e => e.code === 'EMAIL_NOT_CONFIGURED');
  let calls = 0;
  const { service } = await emailFixture(async () => { calls++; throw { $metadata: { httpStatusCode: 403 } }; });
  await assert.rejects(service.emailContact('a', 'friend', { ...emailInput(), subject: 'Hello\r\nBcc: someone' }), e => e.code === 'INVALID_PAYLOAD');
  await assert.rejects(service.emailContact('a', 'friend', emailInput()), e => e.code === 'EMAIL_SEND_REJECTED');
  await assert.rejects(service.emailContact('a', 'friend', emailInput()), e => e.code === 'EMAIL_SEND_REJECTED');
  assert.equal(calls, 1);
});


test('contact deletion is owner-scoped, repeatable, and preserves sharing, alerts and other contacts', async () => {
  const { service, store } = await fixture();
  const contact = { id: 'remove-me', name: 'Friend', relationship: 'Friend', email: 'b@example.test' };
  await service.contact('a', contact);
  await service.contact('a', { ...contact, id: 'keep-me' });
  await service.contact('b', contact);
  await service.createShare('a', payload());
  await service.preferences('b', granted);
  await service.alertPermission('b', { email: 'a@example.test', allowed: true });
  await service.alert('a', { requestId: 'alert-delete-test', email: 'b@example.test', message: 'Hello' });
  const before = await store.read('a');
  assert.deepEqual(await service.removeContact('a', 'remove-me'), { deleted: true });
  await service.removeContact('a', 'remove-me');
  const after = await store.read('a');
  assert.deepEqual(after.contacts.map(c => c.id), ['keep-me']);
  assert.deepEqual(after.outgoing, before.outgoing);
  assert.deepEqual(after.preferences, before.preferences);
  const recipient = await service.snapshot('b');
  assert.equal(recipient.contacts.length, 1);
  assert.equal(recipient.alerts.length, 1);
  assert.deepEqual(recipient.alertSenders, ['a@example.test']);
  assert.equal(recipient.incoming.length, 1);
  const mailService = new SecurityApplication(store, { send: async () => assert.fail('Deleted contacts must not receive new emails') });
  await assert.rejects(mailService.emailContact('a', 'remove-me', { ...emailInput(), email: contact.email }), e => e.code === 'NOT_FOUND');
});
