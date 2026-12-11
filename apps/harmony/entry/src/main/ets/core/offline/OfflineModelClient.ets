import { util } from '@kit.ArkTS';
import { http } from '@kit.NetworkKit';
import {
  AnthropicMsgReq,
  OfflineModelManifestItem,
  OpenAiChatMsg,
  OpenAiChatReq,
  OpenAiResponsesReq,
  SseEventData,
  StoredOfflineCred,
} from '../model/RpcTypes';

export interface OfflineStreamResult {
  text: string;
  statusCode: number;
}

interface OfflineRequestPlan {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * Builds the vendor request for one offline turn. The computer decides which API each granted
 * model speaks; the phone only formats the same conversation for that API, always streaming.
 */
function planRequest(
  model: OfflineModelManifestItem,
  cred: StoredOfflineCred,
  systemPrompt: string,
  messages: Array<OpenAiChatMsg>,
): OfflineRequestPlan {
  const base = model.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  headers['Content-Type'] = 'application/json';
  headers['Accept'] = 'text/event-stream';
  const maxTok = model.maxTokens && model.maxTokens > 0 ? Math.min(model.maxTokens, 4096) : 2048;
  let url = '';
  let body = '';
  if (model.api === 'anthropic-messages') {
    url = base.endsWith('/v1/messages')
      ? base
      : base.endsWith('/v1')
        ? `${base}/messages`
        : `${base}/v1/messages`;
    headers['x-api-key'] = cred.key;
    headers['anthropic-version'] = '2023-06-01';
    const req: AnthropicMsgReq = {
      model: model.modelId,
      max_tokens: maxTok,
      system: systemPrompt,
      messages,
      stream: true,
    };
    body = JSON.stringify(req);
  } else if (model.api === 'openai-responses') {
    url = base.endsWith('/responses') ? base : `${base}/responses`;
    headers['Authorization'] = `Bearer ${cred.key}`;
    const req: OpenAiResponsesReq = {
      model: model.modelId,
      instructions: systemPrompt,
      input: messages,
      max_output_tokens: maxTok,
      stream: true,
    };
    body = JSON.stringify(req);
  } else {
    url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    headers['Authorization'] = `Bearer ${cred.key}`;
    const full: Array<OpenAiChatMsg> = [{ role: 'system', content: systemPrompt }, ...messages];
    const req: OpenAiChatReq = {
      model: model.modelId,
      messages: full,
      max_tokens: maxTok,
      stream: true,
    };
    body = JSON.stringify(req);
  }
  if (cred.headers) {
    const keys = Object.keys(cred.headers);
    for (let i = 0; i < keys.length; i++) {
      headers[keys[i]] = cred.headers[keys[i]];
    }
  }
  return { url, headers, body };
}

/** Text carried by one SSE `data:` event for the given API, or '' when it carries none. */
function deltaOf(api: string, ev: SseEventData): string {
  if (api === 'anthropic-messages') {
    if (ev.type === 'content_block_delta' && typeof ev.delta === 'object' && ev.delta?.text) {
      return ev.delta.text;
    }
    return '';
  }
  if (api === 'openai-responses') {
    return ev.type === 'response.output_text.delta' && typeof ev.delta === 'string' ? ev.delta : '';
  }
  const c = ev.choices?.[0]?.delta?.content;
  return typeof c === 'string' ? c : '';
}

/**
 * Streams one reply straight from the model vendor while the computer is unreachable.
 * `onText` receives the accumulated text after every delta.
 */
export async function streamOfflineReply(
  model: OfflineModelManifestItem,
  cred: StoredOfflineCred,
  systemPrompt: string,
  messages: Array<OpenAiChatMsg>,
  onText: (fullText: string) => void,
): Promise<OfflineStreamResult> {
  const plan = planRequest(model, cred, systemPrompt, messages);
  const client = http.createHttp();
  const decoder = util.TextDecoder.create('utf-8');
  let text = '';
  let buffer = '';
  try {
    client.on('dataReceive', (ab: ArrayBuffer) => {
      buffer += decoder.decodeToString(new Uint8Array(ab), { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const chunk = deltaOf(model.api, JSON.parse(data) as SseEventData);
          if (chunk.length > 0) {
            text += chunk;
            onText(text);
          }
        } catch {
          // Ignore partial or non-JSON SSE keepalive lines.
        }
      }
    });
    const statusCode = await client.requestInStream(plan.url, {
      method: http.RequestMethod.POST,
      header: plan.headers,
      extraData: plan.body,
      connectTimeout: 15000,
      readTimeout: 60000,
    });
    return { text, statusCode };
  } finally {
    client.destroy();
  }
}
