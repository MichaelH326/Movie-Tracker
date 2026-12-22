// The security rules, tried against Firebase's own emulator: npm run test:rules (needs Java)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-kinora';
const HOST = `http://${process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'}`;
const DOCS = `projects/${PROJECT}/databases/(default)/documents`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** The emulator takes unsigned tokens, so a test can be anyone. */
const as = (uid) => (uid ? { authorization: `Bearer ${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, iat: 1, exp: 9999999999, firebase: { sign_in_provider: 'google.com' } })}.` } : {});

const good = (over = {}) => ({
  v: { integerValue: 1 }, line: { stringValue: 'abc' }, n: { integerValue: 1 },
  data: { bytesValue: Buffer.from('library').toString('base64') }, ...over,
});
async function write(uid, path, fields = good(), { stamp = true } = {}) {
  const res = await fetch(`${HOST}/v1/${DOCS}:commit`, { method: 'POST', headers: { ...as(uid), 'content-type': 'application/json' }, body: JSON.stringify({
    writes: [{ update: { name: `${DOCS}/${path}`, fields }, ...(stamp && { updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }) }],
  }) });
  return res.status;
}
const call = async (method, uid, path) => (await fetch(`${HOST}/v1/${DOCS}/${path}`, { method, headers: as(uid) })).status;
const OK = 200, DENIED = 403;

beforeEach(async () => { await fetch(`${HOST}/emulator/v1/${DOCS}`, { method: 'DELETE' }); });

test('people can save, read and delete their own library', async () => {
  assert.equal(await write('ann', 'libraries/ann'), OK);
  assert.equal(await call('GET', 'ann', 'libraries/ann'), OK);
  assert.equal(await call('DELETE', 'ann', 'libraries/ann'), OK);
  assert.equal(await call('GET', 'ann', 'libraries/ann'), 404);
});

test('nobody else can, signed in or not', async () => {
  await write('ann', 'libraries/ann');
  for (const other of ['bob', null]) {
    assert.equal(await call('GET', other, 'libraries/ann'), DENIED);
    assert.equal(await call('DELETE', other, 'libraries/ann'), DENIED);
    assert.equal(await write(other, 'libraries/ann', good({ n: { integerValue: 2 } })), DENIED);
    assert.equal(await write(other, 'libraries/cat'), DENIED);
  }
});

test('libraries can’t be listed, not even by their owners', async () => {
  await write('ann', 'libraries/ann');
  for (const who of ['ann', 'bob', null]) assert.equal(await call('GET', who, 'libraries'), DENIED);
});

test('everything outside libraries is closed', async () => {
  for (const path of ['users/ann', 'libraries/ann/more/x', 'other/x']) {
    assert.equal(await write('ann', path), DENIED);
    assert.equal(await call('GET', 'ann', path), DENIED);
  }
});

test('a write has to follow the latest revision', async () => {
  const n = (v, line = 'abc') => good({ n: { integerValue: v }, line: { stringValue: line } });
  assert.equal(await write('ann', 'libraries/ann', n(2)), DENIED);
  assert.equal(await write('ann', 'libraries/ann', n(1)), OK);
  assert.equal(await write('ann', 'libraries/ann', n(1)), DENIED);
  assert.equal(await write('ann', 'libraries/ann', n(3)), DENIED);
  assert.equal(await write('ann', 'libraries/ann', n(2, 'other')), DENIED);
  assert.equal(await write('ann', 'libraries/ann', n(2)), OK);
});

test('only a library fits: no extra, missing, wrong or oversized fields', async () => {
  const no = async (fields, opt) => assert.equal(await write('ann', 'libraries/ann', fields, opt), DENIED);
  await no(good({ extra: { stringValue: 'x' } }));
  await no(good({ data: { stringValue: 'x' } }));
  await no(good({ line: { stringValue: 'x'.repeat(41) } }));
  await no(good({ data: { bytesValue: Buffer.alloc(1000001).toString('base64') } }));
  await no(good(), { stamp: false });
  await no(good({ at: { timestampValue: '2020-01-01T00:00:00Z' } }), { stamp: false });
  const { v, ...without } = good();
  await no(without);
  assert.equal(await write('ann', 'libraries/ann', good({ data: { bytesValue: Buffer.alloc(1000000).toString('base64') } })), OK);
});
