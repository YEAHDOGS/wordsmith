// Needs you holds only yes/no or multiple-choice questions: cleanRow (every write of notes.ask, from the agent API,
// MCP and sync) refuses any other ask, and parseAsk reads the question and its one-key options.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASK_RULE, MAX_STATUS, cleanRow, isChoiceAsk, parseAsk } from '../src/lib/models.js';

const YES_NO = 'Merge PR 69 now?\n1. Yes\n2. No';
const CHOICE = 'Which mail relay for the waitlist?\n1. Cloudflare Email Routing (recommended)\n2. Resend free tier\n3. Hold off';

test('a yes/no question is accepted', () => {
  assert.deepEqual(cleanRow('notes', { ask: YES_NO }), { ask: YES_NO });
});

test('a multiple-choice question is accepted and read as question plus options', () => {
  assert.equal(cleanRow('notes', { ask: CHOICE }).ask, CHOICE);
  const { question, options } = parseAsk(CHOICE);
  assert.equal(question, 'Which mail relay for the waitlist?');
  assert.deepEqual(options.map((option) => option.key), ['1', '2', '3']);
});

test('clearing the ask is always allowed', () => {
  assert.deepEqual(cleanRow('notes', { ask: '' }), { ask: '' });
  assert.deepEqual(cleanRow('notes', { ask: '  \n ' }), { ask: '' });
});

test('an open question with no options is refused', () => {
  assert.throws(() => cleanRow('notes', { ask: 'What should Castle do about Plaid?' }), { message: ASK_RULE });
});

test('a single option is not a choice', () => {
  assert.throws(() => cleanRow('notes', { ask: 'Ship it?\n1. Yes' }), { message: ASK_RULE });
});

test('options without a question are refused', () => {
  assert.throws(() => cleanRow('notes', { ask: '1. Yes\n2. No' }), { message: ASK_RULE });
});

test('a repeated key counts once', () => {
  assert.equal(isChoiceAsk('Pick one\n1. A\n1. B'), false);
  assert.equal(isChoiceAsk('Pick one\n1. A\n2) B'), true);
});

test('the length limit still holds', () => {
  const long = `${'x'.repeat(MAX_STATUS)}\n1. Yes\n2. No`;
  assert.throws(() => cleanRow('notes', { ask: long }), /longer than/);
});

test('ask must be text', () => {
  assert.throws(() => cleanRow('notes', { ask: 5 }), /must be text/);
});
