import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { describe, expect, it, vi } from 'vitest';
import { invokeBounded } from './bounded-call';
import {
  bothEnds,
  followUpPrompt,
  followUpTurns,
  NEXT_PROMPT_MAX_CHARS,
  NEXT_PROMPT_TURNS,
  openingPrompt,
  parseNextPrompt,
} from './next-prompt';

const textOf = (message: BaseMessage): string => String(message.content);

describe('parseNextPrompt', () => {
  it.each([
    ['Turn the brief into slides.', 'Turn the brief into slides.'],
    ['  "Turn the brief into slides."\n', 'Turn the brief into slides.'],
    ['“Turn the brief into slides.”', 'Turn the brief into slides.'],
    ['„Mach daraus Folien.“', 'Mach daraus Folien.'],
    [
      `Let's continue with "Reef survey".`,
      `Let's continue with "Reef survey".`,
    ],
  ])('reads %j', (answer, suggestion) => {
    expect(parseNextPrompt(answer)).toBe(suggestion);
  });

  it.each([
    '',
    'NONE',
    'none.',
    '"NONE"',
    '…',
    'First option\nSecond option',
    '<message>Turn it into slides</message>',
    'a'.repeat(NEXT_PROMPT_MAX_CHARS + 1),
  ])('offers nothing for %j', (answer) => {
    expect(parseNextPrompt(answer)).toBeNull();
  });
});

describe('followUpTurns', () => {
  const thread = (...messages: BaseMessage[]): BaseMessage[] =>
    messages.reverse();

  it('gives the latest turns oldest first, with the reply they end in', () => {
    const result = followUpTurns(
      thread(
        new HumanMessage({ id: 'h1', content: 'Draft a brief' }),
        new AIMessage({ id: 'a1', content: 'Here is a draft.' }),
        new AIMessage({ id: 'hidden', content: 'attachment text' }),
      ),
      (message) => (message.id === 'hidden' ? null : textOf(message)),
    );
    expect(result).toEqual({
      replyId: 'a1',
      turns: [
        { speaker: 'person', text: 'Draft a brief' },
        { speaker: 'assistant', text: 'Here is a draft.' },
      ],
    });
  });

  it('gives nothing for a thread whose last message is still unanswered, or an empty one', () => {
    expect(
      followUpTurns(
        thread(
          new AIMessage({ id: 'a1', content: 'Done.' }),
          new HumanMessage({ id: 'h2', content: 'And now?' }),
        ),
        textOf,
      ),
    ).toBeNull();
    expect(followUpTurns([], textOf)).toBeNull();
  });

  it('keeps at most NEXT_PROMPT_TURNS messages, the newest', () => {
    const many = Array.from(
      { length: 20 },
      (_, i) => new AIMessage({ id: `a${i}`, content: `reply ${i}` }),
    );
    const result = followUpTurns(thread(...many), textOf);
    expect(result?.turns).toHaveLength(NEXT_PROMPT_TURNS);
    expect(result?.turns.at(-1)?.text).toBe('reply 19');
  });
});

describe('the prompts', () => {
  it('keep the end of a long last reply, where its offer is', () => {
    const offer = 'Shall I turn this into slides?';
    const prompt = followUpPrompt([
      { speaker: 'person', text: 'Write the report' },
      { speaker: 'assistant', text: `${'word '.repeat(5_000)}${offer}` },
    ]);
    expect(prompt).toContain(offer);
    expect(prompt.length).toBeLessThan(6_000);
  });

  it('bothEnds keeps within its budget and leaves a short text alone', () => {
    expect(bothEnds('short', 10)).toBe('short');
    expect(bothEnds('a'.repeat(50) + 'b'.repeat(50), 30)).toBe(
      `${'a'.repeat(10)}\n[…]\n${'b'.repeat(20)}`,
    );
  });

  it('a new chat names its language and says when memory is empty', () => {
    const input = {
      memory: '',
      recentChats: [
        { title: 'Reef survey', lastUpdatedAt: '2026-12-01T10:00' },
      ],
      today: '2026-12-22',
    };
    expect(openingPrompt(input)).toContain('Today is 2026-12-22.\n');
    expect(openingPrompt(input)).toContain('- Reef survey (2026-12-01)');
    expect(openingPrompt(input)).toContain('(nothing)');
    expect(openingPrompt({ ...input, language: 'de' })).toContain('code "de"');
  });
});

describe('invokeBounded', () => {
  it('gives up on a provider that ignores the signal, and clears its timer', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const call = invokeBounded(
        {
          invoke: (_prompt, options) => {
            signal = options?.signal;
            return new Promise(() => undefined);
          },
        },
        'prompt',
        { timeoutMs: 50, label: 'next prompt' },
      );
      await Promise.all([
        expect(call).rejects.toThrow('timed out after 50 ms'),
        vi.advanceTimersByTimeAsync(50),
      ]);
      expect(signal?.aborted).toBe(true);

      const answer = new AIMessageChunk('ok');
      await expect(
        invokeBounded({ invoke: async () => answer }, 'prompt', {
          timeoutMs: 50,
          label: 'next prompt',
        }),
      ).resolves.toBe(answer);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
