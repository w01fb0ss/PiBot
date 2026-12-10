import { t } from '../I18n';
import {
  ConversationView,
  MessageAttachmentView,
  MessageQuestionView,
  MessageView,
  QuestionOptionView,
  ToolStepView,
} from '../model/ViewModels';
import { ChatHistoryRpcParams, RawMessageEntry } from '../model/RpcTypes';
import { EncryptedSessionHandle } from '../pibot_link_bundle';
import { HISTORY_PAGE, HISTORY_TAIL } from '../model/StoreKeys';

export function extractMessageText(m: RawMessageEntry): string {
  let text = m.text ?? '';
  if (!text && typeof m.content === 'string') {
    text = m.content;
  } else if (!text && Array.isArray(m.content)) {
    text = m.content
      .map((p) => (p.type === 'text' ? (p.text ?? '') : ''))
      .filter((s) => s.length > 0)
      .join('\n');
  }
  return text.trim();
}

export function toPreviewLine(raw: string): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, t('codePlaceholder'))
    .replace(/[#>*`_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 60 ? `${cleaned.slice(0, 60)}…` : cleaned;
}

export function sortConversations(list: Array<ConversationView>): Array<ConversationView> {
  return [...list].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1;
    if (!a.pinned && b.pinned) return 1;
    if (a.pinned && b.pinned && a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function mapRawMessages(
  rows: Array<RawMessageEntry>,
  conversationId: string,
  convName: string,
  genUuid: () => string,
): Array<MessageView> {
  return rows.map((m): MessageView => {
    const text = extractMessageText(m);
    const tools: Array<ToolStepView> = [];
    if (Array.isArray(m.tools)) {
      for (const item of m.tools) {
        tools.push({
          toolCallId: item.toolCallId ?? genUuid(),
          tool: item.tool ?? 'tool',
          status: item.status ?? 'done',
          summary: item.summary ?? '',
        });
      }
    }
    const attachments: Array<MessageAttachmentView> = [];
    if (Array.isArray(m.attachments)) {
      for (const att of m.attachments) {
        attachments.push({
          id: att.id ?? att.attachmentId,
          name: att.name ?? 'file',
          kind: att.kind ?? 'file',
          mimeType: att.mimeType,
        });
      }
    }
    let question: MessageQuestionView | undefined;
    const pause = m.usage?.executionPause;
    if (pause && Array.isArray(pause.options) && pause.options.length > 0) {
      const opts: Array<QuestionOptionView> = [];
      for (const opt of pause.options) {
        if (opt.id && opt.label) {
          opts.push({ id: opt.id, label: opt.label, description: opt.description });
        }
      }
      if (opts.length > 0) {
        question = {
          question: pause.question ?? pause.prompt ?? '',
          options: opts,
        };
      }
    }
    const mappedStatus: 'queued' | 'streaming' | 'sent' | 'failed' =
      m.status === 'streaming' ? 'streaming' : m.status === 'failed' ? 'failed' : 'sent';
    return {
      id: m.id ?? genUuid(),
      conversationId,
      role: m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant',
      senderName: m.senderName ?? (m.role === 'user' ? t('meLabel') : convName),
      text:
        text ||
        (tools.length > 0 || question
          ? ''
          : attachments.length > 0
            ? t('attachmentPlaceholder')
            : t('messagePlaceholder')),
      createdAt: m.createdAt ?? new Date().toISOString(),
      status: mappedStatus,
      runId: m.runId,
      tools: tools.length > 0 ? tools : undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
      question,
    };
  });
}

export async function fetchHistoryDelta(
  session: EncryptedSessionHandle,
  conv: ConversationView,
  local: Array<MessageView>,
  genUuid: () => string,
): Promise<Array<MessageView> | null> {
  const read = async (limit: number): Promise<Array<MessageView> | null> => {
    const params: ChatHistoryRpcParams = {
      botId: conv.kind === 'bot' ? conv.id : undefined,
      groupId: conv.kind === 'group' ? conv.id : undefined,
      topicId: conv.topicId,
      limit,
    };
    const raw = await session.callJson('chat.history', JSON.stringify(params));
    const rows = JSON.parse(raw) as Array<RawMessageEntry>;
    if (!Array.isArray(rows)) return null;
    return mapRawMessages(rows, conv.id, conv.name, genUuid);
  };

  const settledLocal = local.filter((m) => m.status !== 'streaming');
  if (settledLocal.length > 0) {
    const tail = await read(HISTORY_TAIL);
    if (tail !== null) {
      if (tail.length < HISTORY_TAIL) {
        return tail;
      }
      const firstId = tail[0].id;
      const at = settledLocal.findIndex((m) => m.id === firstId);
      if (at >= 0) {
        const tailIds = new Set<string>(tail.map((m) => m.id));
        const hasDupBefore = settledLocal.slice(0, at).some((m) => tailIds.has(m.id));
        if (!hasDupBefore) {
          return [...settledLocal.slice(0, at), ...tail];
        }
      }
    }
  }
  return await read(HISTORY_PAGE);
}
