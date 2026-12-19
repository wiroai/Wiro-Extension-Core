import { describe, expect, it } from 'vitest';
import { readRefusal } from '../src/wiro/refusal.js';

// Wiro's refusals as the API sends them: result false, and error items whose code says why.
const KEY_RULE = 'This API key can\'t use Image Generation models, and ByteDance/seedream-5-5 is one of them. '
  + 'Model Access rules decide which models can run.';
const LEFT_LIMIT = 'The daily spend limit for the browser extensions has $3.10 left of $5.00, and this run costs $4.00. '
  + 'Runs in progress hold $1.20 of it. It resets at 00:00 UTC.';
const TEAM_LIMIT = 'This team\'s monthly spend limit is reached ($500.00 of $500.00). It resets on December 1, 2026 at 00:00 UTC.';
const CONCURRENT = 'You have reached your concurrent task limit. With your current balance of $4.00, you can run up to 2 tasks at '
  + 'the same time. Add funds to increase your limit.';

const refused = (...errors: unknown[]) => ({ result: false, errors });

describe('refusals', () => {
  it('keeps Wiro\'s sentence of a Model Access refusal and says which key it means', () => {
    const refusal = readRefusal(refused({ code: 92, message: KEY_RULE }), 'run');
    expect(refusal?.code).toBe(92);
    expect(refusal?.message).toBe(KEY_RULE);
    expect(refusal?.action).toEqual({ kind: 'page', path: '/panel/controls/model-access', label: 'Open Model Access' });
    // The panel never showed a key, so the line says which one it is.
    expect(refusal?.help).toBe('This extension runs with the API key of the project you chose when you signed in. '
      + 'Nothing was charged. The account owner, a team admin or the organization owner can change this rule on the Model Access page.');
    const team = readRefusal(refused({ code: 92, message: 'You can\'t use google/veo3-1 in this team.' }));
    expect(team?.help).not.toContain('API key');
  });

  it('keeps the left, held and reset parts of a spend-limit refusal and offers a cheaper setting', () => {
    const refusal = readRefusal(refused({ code: 93, message: LEFT_LIMIT }), 'run');
    expect(refusal?.message).toBe(LEFT_LIMIT);
    expect(refusal?.action).toEqual({ kind: 'page', path: '/panel/controls/spend-limits', label: 'Open Spend Limits' });
    expect(refusal?.help).toBe('Nothing was charged. A cheaper setting may fit what is left, or the account owner, a team admin '
      + 'or the organization owner can raise this limit on the Spend Limits page.');
    const used = readRefusal(refused({ code: 93, message: TEAM_LIMIT }), 'studio');
    expect(used?.help).toBe('Nothing was charged. The account owner, a team admin or the organization owner can raise this '
      + 'limit on the Spend Limits page.');
  });

  // Wiro names the work in a known-price refusal: a run, an agent purchase or a workflow.
  it.each(['run', 'purchase', 'workflow'])('offers a cheaper setting whatever the work is called (%s)', what => {
    const limit = `This team's monthly spend limit has $2.00 left of $50.00, and this ${what} costs $5.00. It resets on December 1, 2026 at 00:00 UTC.`;
    const refusal = readRefusal(refused({ code: 93, message: limit }));
    expect(refusal?.message).toBe(limit);
    expect(refusal?.help).toContain('A cheaper setting may fit what is left');
  });

  it('finds the refusal after another error, with its code as text', () => {
    const refusal = readRefusal(refused({ code: 0, message: 'Something else.' }, { code: '92', message: KEY_RULE }));
    expect([refusal?.code, refusal?.message]).toEqual([92, KEY_RULE]);
    // An item without a sentence: the answer's sentences stand in.
    expect(readRefusal(refused({ code: 93 }, 'The limit is used up.'))?.message).toBe('The limit is used up.');
    expect(readRefusal(refused({ code: 92 }))?.message).toBe('A Model Access rule blocks this model.');
  });

  it('offers funds for the balance and the number of runs at once, with words for a store build', () => {
    const balance = readRefusal(refused({ code: 97, message: 'Insufficient balance' }), 'run');
    expect(balance).toEqual({
      code: 97,
      message: 'Your Wiro wallet balance is too low to start this run.',
      help: 'Nothing was charged.',
      action: { kind: 'funds' },
      store: { message: 'Your credit balance is too low to start this run.', help: 'Nothing was charged.' },
    });
    const many = readRefusal(refused({ code: 96, message: CONCURRENT }), 'run');
    expect([many?.message, many?.help, many?.action]).toEqual([CONCURRENT, 'Nothing was charged. A run that ends frees a place.', { kind: 'funds' }]);
    expect(many?.store?.message).not.toContain('$');
  });

  it('leaves every other error to its own message', () => {
    expect(readRefusal(refused({ code: 0, message: 'Parameter prompt is required.' }))).toBeUndefined();
    expect(readRefusal({ result: false, errors: 'x' })).toBeUndefined();
    expect(readRefusal({ result: false })).toBeUndefined();
  });
});
