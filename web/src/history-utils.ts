import { canonicalMessageText, timelineImageAttachments } from './history-merge';
export { mergeHistorySnapshot, prependHistoryPage, timelineImageAttachments } from './history-merge';
import {
  parseAssistantMessage,
  parseUserMessage,
  mergeMessageContexts,
} from '../../src/shared/message-content';
import type { MessageContext } from '../../src/shared/message-content';
import { imageAttachmentFields, userImageAttachments } from '../../src/shared/user-image';
import {
  normalizeContextCompaction,
  type ContextCompaction,
} from '../../src/shared/context-compaction';
import {
  normalizeTimelineNotice,
  type TimelineNotice,
} from '../../src/shared/timeline-notice';
import { normalizeTurnProgress, type TurnFileProgress } from '../../src/shared/turn-progress';
import { localFileName, localFilePathFromHref } from './file-utils';
import {
  normalizeAsyncQuestions, normalizeQuestionReplies, questionReplyText,
  type AsyncQuestion, type QuestionReply,
} from '../../src/shared/async-questions';

export { parseAssistantMessage } from '../../src/shared/message-content';

const ATTACHMENT_STORAGE_KEY = 'bridge.knownAttachments.v2';
const LOCAL_MARKDOWN_IMAGE_PATTERN = /!\[([^\]\r\n]*)\]\(\s*(?:<([^>\r\n]+)>|((?:file:\/\/\/|[A-Za-z]:[\\/])[^)\r\n]+))\s*\)/i;
const VISUALIZATION_MARKER_PATTERN = /(?:^|\r?\n)[ \t]*(?:visualize[ \t]+|\uE200visualize\uE202)\{[^\r\n{}]*"path"\s*:\s*("(?:\\.|[^"\\])*")[^\r\n{}]*\}[ \t]*(?:\uE201)?[ \t]*(?=\r?\n|$)/i;

type TurnItem = {
  questions?: AsyncQuestion[];
  questionReplies?: QuestionReply[];
  type?: string;
  turnId?: string;
  phase?: string;
  status?: string;
  text?: string;
  name?: string;
  input?: string;
  output?: string;
  contexts?: MessageContext[];
  attachment?: ImageAttachment;
  attachments?: ImageAttachment[];
  fileChanges?: TurnFileProgress;
  compaction?: ContextCompaction;
  notice?: TimelineNotice;
  createdAt?: number | string | null;
  updatedAt?: number | string | null;
  completedAt?: number | string | null;
  timestamp?: number | string | null;
};

export type Turn = {
  id: string;
  status?: string;
  startedAt?: number | string | null;
  completedAt?: number | string | null;
  items?: TurnItem[];
};

export type TimelineKind = 'user' | 'assistant' | 'progress' | 'system' | 'error';
export type ImageAttachment = { path: string; name: string; source?: 'generated' | 'local' };
export type VisualizationArtifact = { path: string; name: string; source: 'visualize' };
export type TimelineItem = {
  compactionProgress?: { startedAt: number; status: 'inProgress' | 'completed' };
  questions?: AsyncQuestion[];
  questionReplies?: QuestionReply[];
  id: string;
  kind: TimelineKind;
  text: string;
  historyTurnId?: string;
  historySource?: 'appServer' | 'rollout';
  transient?: boolean;
  attachment?: ImageAttachment;
  attachments?: ImageAttachment[];
  visualization?: VisualizationArtifact;
  compaction?: ContextCompaction;
  notice?: TimelineNotice;
  contexts?: MessageContext[];
  completedAt?: number | string | null;
  fileChanges?: TurnFileProgress;
  // Keep message boundaries when a process block spans history pages.
  progressParts?: { text: string; completedAt?: number | string | null }[];
};
export type KnownAttachment = ImageAttachment & { savedAt: number };

export function acknowledgeOptimisticUser(items: TimelineItem[], id: string, sentAt: number) {
  // History may arrive before the send response and adopt the optimistic ID.
  // Never replace its persisted timestamp with the later receipt time.
  return items.map(item => item.id === id && item.kind === 'user' && item.transient
    ? { ...item, completedAt: sentAt } : item);
}

export function isDuplicateFinalProgress(progressText: string, assistantText: string) {
  const progress = canonicalMessageText(progressText);
  return Boolean(progress) && progress === canonicalMessageText(assistantText);
}

export function appendUniqueTimelineError(items: TimelineItem[], item: TimelineItem) {
  const previous = items.at(-1);
  if (item.kind === 'error' && previous?.kind === 'error' && previous.text === item.text) return items;
  return [...items, item];
}

export function appendStreamedMessageText(current: string, delta: string, newItem: boolean) {
  if (!newItem || !current || !delta) return `${current}${delta}`;
  const trailingNewlines = current.match(/\n*$/)?.[0].length || 0;
  const leadingNewlines = delta.match(/^\n*/)?.[0].length || 0;
  return `${current}${'\n'.repeat(Math.max(0, 2 - trailingNewlines - leadingNewlines))}${delta}`;
}

export function latestTurnProgressItemId(items: TimelineItem[]) {
  let latestUserIndex = -1;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]?.kind === 'user') {
      latestUserIndex = index;
      break;
    }
  }
  for (let index = items.length - 1; index > latestUserIndex; index -= 1) {
    const item = items[index];
    if (item?.kind === 'progress' && item.text.trim()) return item.id;
  }
  return null;
}

export function attachLatestAssistantFileChanges(items: TimelineItem[], progress: unknown) {
  const files = normalizeTurnProgress(progress).files;
  if (!files) return items;
  let latestUserIndex = -1;
  let assistantIndex = -1;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (assistantIndex < 0 && items[index]?.kind === 'assistant' && items[index]?.text.trim()) {
      assistantIndex = index;
    }
    if (items[index]?.kind === 'user') {
      latestUserIndex = index;
      break;
    }
  }
  if (assistantIndex <= latestUserIndex) return items;
  return items.map((item, index) => index === assistantIndex ? { ...item, fileChanges: files } : item);
}

export function historyItems(turns: Turn[], source?: string) {
  const historySource = source === 'appServer' ? 'appServer'
    : source === 'rolloutTail' || source === 'rolloutPage' ? 'rollout' : undefined;
  const items: TimelineItem[] = [];
  for (const turn of [...(turns || [])].reverse()) {
    for (const [index, item] of (turn.items || []).entries()) {
      const type = item.type || '';
      const rawText = item.text?.trim();
      const userItem = /user/i.test(type);
      const localMarkdownImage = userItem ? undefined : extractLocalMarkdownImage(rawText || '');
      const visualization = userItem ? undefined : extractVisualizationArtifact(rawText || '');
      const structuredImages = timelineImageAttachments(item);
      const attachments = structuredImages.length ? structuredImages
        : userItem ? userImageAttachments(rawText) : localMarkdownImage ? [localMarkdownImage] : [];
      const hasImages = attachments.length > 0;
      let presentationText = rawText || '';
      if (localMarkdownImage && attachments[0] === localMarkdownImage) {
        presentationText = stripLocalMarkdownImage(presentationText);
      }
      if (visualization) presentationText = stripVisualizationMarker(presentationText);
      const content = userItem
        ? parseUserMessage(rawText || '')
        : parseAssistantMessage(presentationText);
      const questions = normalizeAsyncQuestions(item.questions);
      const questionReplies = normalizeQuestionReplies(item.questionReplies) || content.questionReplies;
      const text = questionReplies ? questionReplyText(questionReplies) : content.text;
      const historyTurnId = item.turnId?.trim() || turn.id;
      const compaction = type === 'contextCompaction'
        ? normalizeContextCompaction(item.compaction)
        : undefined;
      const notice = type === 'timelineNotice'
        ? normalizeTimelineNotice(item.notice)
        : undefined;
      let kind: TimelineKind | null = null;
      const displayText = questions ? questions.map((question) => question.title).join('\n\n') : text || '';
      if (questions) kind = 'assistant';
      else if (compaction || notice) kind = 'system';
      else if (userItem && (text || hasImages)) kind = 'user';
      else if (/agent|assistant|message/i.test(type) && (text || hasImages || visualization)) {
        kind = !item.phase || item.phase === 'final_answer' ? 'assistant' : 'progress';
      }
      if (!kind || (!displayText && !hasImages && !visualization && !compaction && !notice)) continue;
      const previous = items.at(-1);
      if (kind === 'progress' && !visualization && !hasImages
        && previous?.kind === 'progress' && !previous.attachment && !previous.visualization && previous.historyTurnId === historyTurnId) {
        previous.progressParts ||= [{ text: previous.text, completedAt: previous.completedAt }];
        previous.progressParts.push({ text: displayText, completedAt: messageTime(item, turn, kind) });
        previous.text = `${previous.text}\n\n${displayText}`;
        previous.completedAt = messageTime(item, turn, kind) || previous.completedAt;
        continue;
      }
      const completedAt = messageTime(item, turn, kind);
      const fileChanges = kind === 'assistant'
        ? normalizeTurnProgress({ files: item.fileChanges }).files
        : undefined;
      items.push({
        id: `history:${turn.id}:${index}`,
        kind,
        text: displayText,
        historyTurnId,
        ...(historySource ? { historySource } : {}),
        ...imageAttachmentFields(attachments),
        ...(visualization ? { visualization } : {}),
        ...(compaction ? { compaction } : {}),
        ...(notice ? { notice } : {}),
        ...(questions ? { questions } : {}),
        ...(questionReplies ? { questionReplies } : {}),
        contexts: mergeMessageContexts(item.contexts, content.contexts),
        ...(completedAt ? { completedAt } : {}),
        ...(fileChanges ? { fileChanges } : {}),
      });
    }
  }
  return items;
}

function extractLocalMarkdownImage(text: string): ImageAttachment | undefined {
  const image = LOCAL_MARKDOWN_IMAGE_PATTERN.exec(text);
  const rawHref = (image?.[2] || image?.[3] || '')
    .replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '')
    .trim();
  const path = localFilePathFromHref(rawHref);
  if (!path || !/\.(?:jpe?g|png|webp)$/i.test(path)) return undefined;
  return {
    path,
    name: image?.[1]?.trim() || localFileName(path),
    source: 'local',
  };
}

function stripLocalMarkdownImage(text: string) {
  return text
    .replace(LOCAL_MARKDOWN_IMAGE_PATTERN, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractVisualizationArtifact(text: string): VisualizationArtifact | undefined {
  const marker = VISUALIZATION_MARKER_PATTERN.exec(text);
  if (!marker?.[1]) return undefined;
  let href = '';
  try { href = JSON.parse(marker[1]); } catch { return undefined; }
  const path = localFilePathFromHref(href);
  if (!path || !/\.html?$/i.test(path)) return undefined;
  return { path, name: localFileName(path), source: 'visualize' };
}

function stripVisualizationMarker(text: string) {
  return text
    .replace(VISUALIZATION_MARKER_PATTERN, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function historyFingerprint(turns: Turn[], progress?: unknown) {
  return JSON.stringify({
    turns: turns.map((turn) => ({
      id: turn.id,
      status: turn.status,
      startedAt: turn.startedAt,
      completedAt: turn.completedAt,
      items: turn.items?.map((item) => ({
        type: item.type,
        turnId: item.turnId,
        phase: item.phase,
        status: item.status,
        text: item.text,
        input: item.input,
        output: item.output,
        contexts: item.contexts,
        attachment: item.attachment,
        attachments: item.attachments,
        fileChanges: item.fileChanges,
        compaction: item.compaction,
        notice: item.notice,
        questions: item.questions,
        questionReplies: item.questionReplies,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        completedAt: item.completedAt,
        timestamp: item.timestamp,
      })),
    })),
    progress: normalizeTurnProgress(progress),
  });
}

function messageTime(item: TurnItem, turn: Turn, kind: TimelineKind) {
  return item.completedAt || item.updatedAt || item.createdAt || item.timestamp
    || (kind === 'user' ? turn.startedAt : turn.completedAt) || null;
}

export function attachmentRegistryKey(
  threadId: string,
  text: string,
  environmentId = 'personal-pc',
) {
  return `${environmentId}\0${threadId}\0${canonicalMessageText(text)}`;
}

export function resolveTimelineAttachment(
  item: TimelineItem,
  threadId: string | null,
  knownAttachments: Record<string, KnownAttachment>,
  environmentId = 'personal-pc',
) {
  if (item.attachment) return item.attachment;
  if (!threadId) return undefined;
  return knownAttachments[attachmentRegistryKey(threadId, item.text, environmentId)]
    || (environmentId === 'personal-pc'
      ? knownAttachments[`${threadId}\0${canonicalMessageText(item.text)}`]
      : undefined);
}

export function resolveTimelineAttachments(
  item: TimelineItem, threadId: string | null, knownAttachments: Record<string, KnownAttachment>, environmentId: string,
) {
  if (item.attachments?.length) return item.attachments;
  const attachment = resolveTimelineAttachment(item, threadId, knownAttachments, environmentId);
  return attachment ? [attachment] : [];
}

export function loadKnownAttachments(): Record<string, KnownAttachment> {
  try {
    const legacy = JSON.parse(localStorage.getItem('bridge.knownAttachments') || '{}') as Record<string, KnownAttachment>;
    const current = JSON.parse(localStorage.getItem(ATTACHMENT_STORAGE_KEY) || '{}') as Record<string, KnownAttachment>;
    const value = { ...legacy, ...current };
    const now = Date.now();
    const valid = Object.fromEntries(Object.entries(value).filter(([, attachment]) => (
      attachment
      && typeof attachment.path === 'string'
      && typeof attachment.name === 'string'
      && Number.isFinite(attachment.savedAt)
      && now - attachment.savedAt < 24 * 60 * 60 * 1000
    )));
    localStorage.setItem(ATTACHMENT_STORAGE_KEY, JSON.stringify(valid));
    localStorage.removeItem('bridge.knownAttachments');
    return valid;
  } catch {
    return {};
  }
}
