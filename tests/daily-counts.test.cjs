const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { test } = require('node:test');

test('the counter validates events and atomically increments total and allowed source', async t => {
  const { default: { fetch: handle } } = await import('../api/daily-counts.mjs');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const original = process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS;
  process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS = JSON.stringify({
    client_email: 'test@example.com',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' })
  });
  t.after(() => {
    if (original === undefined) delete process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS;
    else process.env.DAILY_COUNTS_FIRESTORE_CREDENTIALS = original;
  });

  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'test-token', expires_in: 3600 });
    }
    assert.match(url, /\/documents:commit$/);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    writes.push(JSON.parse(options.body));
    return Response.json({});
  });
  const request = (body, origin = 'https://www.thedailyfive.net') =>
    new Request('https://www.thedailyfive.net/api/daily-counts', {
      method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin' }, body
    });

  assert.equal((await handle(request('scramble:game_start', 'https://example.com'))).status, 403);
  assert.equal((await handle(request('scramble:game_start\n'))).status, 400);
  assert.equal((await handle(request('word:game_complete:score'))).status, 400);
  assert.equal((await handle(request('scramble:game_start'))).status, 204);
  assert.equal(writes.length, 1);
  const { document, fieldTransforms } = writes[0].writes[0].transform;
  assert.match(document, /\/daily_activity_counts\/\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(fieldTransforms, [{ fieldPath: 'scramble_game_start', increment: { integerValue: '1' } }]);
  const suffix = 'youtube:dailyfive_campaign03_202612:dec03_seven_seconds';
  assert.equal((await handle(request('funnel:home:game_start:' + suffix))).status, 400);
  assert.equal((await handle(request('funnel:word:game_complete:' + suffix + '\n'))).status, 400);
  assert.equal((await handle(request('funnel:word:game_complete:youtube:v5_playalong:private_name'))).status, 400);
  assert.equal((await handle(request('attributed:youtube:dailyfive_campaign03_202612:private_name'))).status, 400);
  assert.equal((await handle(request('funnel:home:page_view:unknown:untagged:unspecified'))).status, 204);
  assert.equal((await handle(request('funnel:word:game_complete:' + suffix))).status, 204);
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2].writes[0].transform.fieldTransforms.map(field => field.fieldPath), [
    'word_game_complete',
    'funnel.word_game_complete.youtube__dailyfive_campaign03_202612__dec03_seven_seconds'
  ]);

  for (const pair of ['word:home_select','scramble:home_select','trivia:home_select','word:first_guess']) {
    assert.equal((await handle(request('funnel:' + pair + ':' + suffix))).status, 204);
    assert.equal(writes.at(-1).writes[0].transform.fieldTransforms[0].fieldPath, pair.replace(':','_'));
  }
  for (const pair of ['home:home_select','scramble:first_guess','trivia:first_guess']) {
    assert.equal((await handle(request('funnel:' + pair + ':' + suffix))).status, 400);
  }
});
