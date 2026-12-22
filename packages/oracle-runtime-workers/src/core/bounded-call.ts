import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';

/**
 * One model call held to `timeoutMs`, and ended early when `signal` aborts
 * (the caller no longer wants the answer). Raced as well as signalled: a
 * provider that ignores the signal still cannot hold the caller past it. The
 * timer and the listener are cleared however the call ends.
 */
export async function invokeBounded(
  model: Pick<BaseChatModel, 'invoke'>,
  prompt: string,
  {
    timeoutMs,
    label,
    signal,
  }: { timeoutMs: number; label: string; signal?: AbortSignal },
): Promise<BaseMessage> {
  const bound = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    const stop = (error: Error): void => {
      bound.abort(error);
      reject(error);
    };
    timer = setTimeout(
      () => stop(new Error(`${label} timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
    onAbort = () => stop(new Error(`${label} was abandoned`));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([
      model.invoke(prompt, { signal: bound.signal }),
      stopped,
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
