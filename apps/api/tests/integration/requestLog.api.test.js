const express = require('express');
const request = require('supertest');
const app = require('../../src/app');
const errorHandler = require('../../src/middleware/errorHandler');
const { requestLog } = require('../../src/utils/logger');

test('every answer carries an id, and no two are the same', async () => {
  const [a, b] = [await request(app).get('/health'), await request(app).get('/health')];
  expect(a.headers['x-request-id']).toMatch(/^[a-f0-9]{12}$/);
  expect(b.headers['x-request-id']).not.toBe(a.headers['x-request-id']);
});

test('a fault on our side is logged with its route but without the ids and text in the address', async () => {
  const lines = [];
  const spies = ['warn', 'error'].map((m) => jest.spyOn(console, m).mockImplementation((...x) => lines.push(x.join(' '))));
  const small = express().use(requestLog);
  small.get('/people/:id', (req, res, next) => next(new Error('boom')));
  small.use(errorHandler);
  const res = await request(small).get('/people/42?search=asha');
  spies.forEach((s) => s.mockRestore());
  expect(res.status).toBe(500);
  expect(res.body.requestId).toBe(res.headers['x-request-id']);
  expect(lines.join('\n')).toMatch(/\[request\] GET \/people\/:id answered 500 after \d+ ms/);
  expect(lines.join('\n')).not.toMatch(/asha/);
});
