import { describe, expect, it, vi } from 'vitest';
import { discardBody } from './discardBody';

describe('discardBody', () => {
  it('reads the body to the end', async () => {
    const res = new Response('{"message":"nope"}', { status: 404 });
    await discardBody(res);
    expect(res.bodyUsed).toBe(true);
  });

  it('reads with text(), never by cancelling the stream', async () => {
    const res = new Response('x', { status: 404 });
    const text = vi.spyOn(res, 'text');
    const cancel = vi.spyOn(res.body!, 'cancel');
    await discardBody(res);
    expect(text).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each([
    ['a body that was already read', () => { const r = new Response('x'); void r.text(); return r; }],
    ['a read that fails', () => {
      const r = new Response('x');
      vi.spyOn(r, 'text').mockRejectedValue(new TypeError('connection reset'));
      return r;
    }],
    ['a text() that throws synchronously', () => ({ text: () => { throw new TypeError('locked'); } }) as unknown as Response],
    ['a response with no text()', () => ({ status: 404, ok: false }) as Response],
    ['a null body', () => new Response(null, { status: 204 })],
  ])('never throws: %s', async (_name, make) => {
    await expect(discardBody(make())).resolves.toBeUndefined();
  });
});
