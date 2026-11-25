// Types of the Mistral chat-completions client (mistral.ts). Pure data: no
// React Native, no SDK imports.

// One message as the model sees it. SuperIndex sends single requests, no
// conversation: a page to transcribe (text + its image) or a recording's
// transcript to split into topics (text only).
export type ChatTurn = {
  role: 'user' | 'assistant';
  text: string;
  // PNGs in base64 (no data: prefix); the client wraps each per the wire
  // format. For a page this is a placeholder the native POST fills from the
  // file (transcribe.ts, IMAGE_PLACEHOLDER).
  images?: string[];
};

// What a send needs: the system prompt (the user's instructions and
// glossary), the messages, and the ceiling of the answer.
export type ChatRequest = {
  system: string;
  turns: ChatTurn[];
  maxTokens: number;
};

export type ChatUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type ChatResult =
  | {
      ok: true;
      text: string;
      usage: ChatUsage;
      // The model stopped because it hit the token ceiling, not because it
      // had finished: the text is CUT (device report 2026-08-12 — a dense
      // page came back half-transcribed and nothing noticed, so it was
      // stored as complete and never re-read).
      truncated?: boolean;
    }
  | {ok: false; reason: string; status?: number};

// Credentials + model selection, parsed from the key file.
export type ModelConfig = {
  apiKey: string;
  model: string;
  maxTokens: number;
  // Extra request fields for this model (SuperIndex: Large 4 needs
  // reasoning_effort, it can no longer be switched off).
  extra?: Record<string, unknown>;
};

// Injected so the client is testable with a fake and carries no
// global `fetch` assumption (on the tablet: the native POST, see
// mistralNative.ts nativeFileFetch).
export type FetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;
