const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveClientId } = require('../middleware/clientAccess');

test('resolveClientId prefers params over body and query', () => {
  const req = {
    params: { clientId: '42' },
    body: { clientId: '99' },
    query: { clientId: '100' },
  };
  assert.equal(resolveClientId(req), 42);
});

test('resolveClientId supports snake_case keys', () => {
  const req = {
    params: {},
    body: { client_id: '77' },
    query: {},
  };
  assert.equal(resolveClientId(req), 77);
});

test('resolveClientId returns null for invalid values', () => {
  const req = {
    params: { clientId: '-1' },
    body: {},
    query: {},
  };
  assert.equal(resolveClientId(req), null);
});
