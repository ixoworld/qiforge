import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';

/**
 * One model call held to `timeoutMs`. Raced as well as signalled: a provider
 * that ignores the signal still cannot hold the caller past it. The timer is
 * cleared however the call ends.
 */
export async function invokeBounded(
  model: Pick<BaseChatModel, 'invoke'>,
  prompt: string,
  { timeoutMs, label }: { timeoutMs: number; label: string },
): Promise<BaseMessage> {
  const bound = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} timed out after ${timeoutMs} ms`);
      bound.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      model.invoke(prompt, { signal: bound.signal }),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
