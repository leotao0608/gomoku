import { STRENGTH } from '../opponents/opponent';
import { AiClient, AiUnavailableError } from './ai.client';

/** A fake HTTP answer, like fetch's Response. */
function answer(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });
}

const GOOD = {
  move: [6, 7],
  book: false,
  forced: false,
  q: 0.12,
  visits: 310,
  simulations: 400,
  seconds: 0.4,
  model: 'run1',
};

describe('AiClient', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.AI_URL = 'http://ai.test:8000/';
    process.env.AI_TIMEOUT_MS = '50';
    // replace the real fetch: these tests never touch the network
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    delete process.env.AI_URL;
    delete process.env.AI_TIMEOUT_MS;
  });

  it('sends the whole game to POST /move and reads the move', async () => {
    fetchSpy.mockResolvedValue(answer(200, GOOD));
    const ai = await new AiClient().chooseMove(
      [
        [7, 7],
        [7, 8],
      ],
      { level: 'hard', simulations: 100 },
    );

    expect(ai).toEqual({
      move: [6, 7],
      book: false,
      forced: false,
      q: 0.12,
      seconds: 0.4,
      model: 'run1',
    });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://ai.test:8000/move'); // AI_URL from the environment, trailing "/" removed
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      moves: [
        [7, 7],
        [7, 8],
      ],
      level: 'hard',
      simulations: 100,
    });
  });

  it('sends only the moves when no strength is given (the service uses its defaults)', async () => {
    fetchSpy.mockResolvedValue(answer(200, GOOD));
    await new AiClient().chooseMove([]);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ moves: [] });
  });

  describe('suggest', () => {
    const TWO = [
      { move: [6, 7], q: 0.3 },
      { move: [8, 8], q: -0.1 },
    ];

    it('sends the game to POST /suggest and reads the moves', async () => {
      fetchSpy.mockResolvedValue(
        answer(200, { suggestions: TWO, simulations: 400, model: 'run1' }),
      );
      expect(
        await new AiClient().suggest([[7, 7]], 3, STRENGTH.medium),
      ).toEqual(TWO);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://ai.test:8000/suggest');
      expect(JSON.parse(init.body as string)).toEqual({
        moves: [[7, 7]],
        count: 3,
        level: 'medium',
        simulations: 400,
      });
    });

    it.each([
      ['no list', {}],
      ['an empty list', { suggestions: [] }],
      ['no q', { suggestions: [{ move: [6, 7] }] }],
      ['a wrong move', { suggestions: [...TWO, { move: [6], q: 0 }] }],
      ['null', { suggestions: [null] }],
    ])('%s -> AiUnavailableError', async (_, body) => {
      fetchSpy.mockResolvedValue(answer(200, body));
      await expect(
        new AiClient().suggest([[7, 7]], 3, STRENGTH.medium),
      ).rejects.toThrow('wrong shape');
    });
  });

  it('service not running -> AiUnavailableError', async () => {
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'));
    await expect(new AiClient().chooseMove([])).rejects.toBeInstanceOf(
      AiUnavailableError,
    );
  });

  it('no answer in time -> AiUnavailableError', async () => {
    // a fetch that only ends when its timeout signal fires, like a service that hangs
    fetchSpy.mockImplementation(
      (_url, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () =>
            reject(init.signal!.reason as Error),
          ),
        ),
    );
    await expect(new AiClient().chooseMove([])).rejects.toThrow(
      'no answer within 50 ms',
    );
  });

  it('an error answer (e.g. 400 or 500) -> AiUnavailableError with the status', async () => {
    fetchSpy.mockResolvedValue(answer(500, 'Internal Server Error'));
    await expect(new AiClient().chooseMove([])).rejects.toThrow('HTTP 500');
  });

  it.each([
    ['not JSON', 'hello'],
    ['no move', { ...GOOD, move: undefined }],
    ['move with 3 numbers', { ...GOOD, move: [1, 2, 3] }],
    ['move not whole numbers', { ...GOOD, move: [1.5, 2] }],
    ['q is text', { ...GOOD, q: 'high' }],
    ['no network name', { ...GOOD, model: undefined }],
  ])(
    'an answer of the wrong shape (%s) -> AiUnavailableError',
    async (_, body) => {
      fetchSpy.mockResolvedValue(answer(200, body));
      await expect(new AiClient().chooseMove([])).rejects.toThrow(
        'wrong shape',
      );
    },
  );
});
