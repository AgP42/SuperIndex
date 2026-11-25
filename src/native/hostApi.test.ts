import {
  HostUnavailable,
  okResult,
  requireResult,
  resultNumber,
  resultString,
  succeeded,
} from './hostApi';

describe('host envelope readers', () => {
  it('okResult reads a served result only', () => {
    expect(okResult({success: true, result: [1]})).toEqual([1]);
    expect(okResult({success: false, error: {message: 'x'}})).toBeNull();
    expect(okResult(null)).toBeNull();
    expect(okResult({success: true})).toBeNull();
  });
  it('requireResult throws HostUnavailable on a refusal, with the host message', () => {
    expect(requireResult({success: true, result: 'ok'}, 'call')).toBe('ok');
    expect(() =>
      requireResult(
        {success: false, error: {message: 'asleep'}},
        'getElements',
      ),
    ).toThrow(HostUnavailable);
    expect(() =>
      requireResult(
        {success: false, error: {message: 'asleep'}},
        'getElements',
      ),
    ).toThrow('getElements: asleep');
    expect(() => requireResult(undefined, 'x')).toThrow('x: no result');
  });
  it('bare values and envelopes both read', () => {
    expect(resultString('/a.note')).toBe('/a.note');
    expect(resultString({success: true, result: '/a.note'})).toBe('/a.note');
    expect(resultString({result: 3})).toBeNull();
    expect(resultNumber(4)).toBe(4);
    expect(resultNumber({result: 7})).toBe(7);
    expect(succeeded(true)).toBe(true);
    expect(succeeded({success: false})).toBe(false);
  });
});

describe('a file the host holds open is not a sleeping device', () => {
  it('a lock/busy refusal is a plain error, so one page fails and the pass goes on', () => {
    const locked = {
      success: false,
      error: {
        message:
          'File is locked. Cannot call this API. Please try again later!',
      },
    };
    expect(() => requireResult(locked, 'getElements')).toThrow(
      'File is locked',
    );
    let caught: unknown;
    try {
      requireResult(locked, 'getElements');
    } catch (e) {
      caught = e;
    }
    expect(caught instanceof HostUnavailable).toBe(false);
    // Anything else still stops the pass.
    expect(() =>
      requireResult(
        {success: false, error: {message: 'no service'}},
        'getElements',
      ),
    ).toThrow(HostUnavailable);
  });
});
