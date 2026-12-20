import {
  lazy, memo, Suspense, useEffect, useMemo, useRef, type RefObject, type UIEventHandler,
} from 'react';
import {
  resolveTimelineAttachments,
  type KnownAttachment,
  type TimelineItem,
} from './history-utils';
import { t } from './i18n';
import type { TextPreviewDocument, TurnDiffDocument } from './app-types';
import type { QuestionReply } from '../../src/shared/async-questions';
import { AsyncQuestionCard } from './async-question-card';

const MessageBubble = lazy(() => import('./message-bubble').then((module) => ({
  default: module.MessageBubble,
})));

export function preloadMessageBubble() {
  // A failed speculative load must not block connecting or fetching history.
  void import('./message-bubble').catch(() => undefined);
}

type ConversationTimelineProps = {
  onEditMessage?: (item: TimelineItem) => void;
  editDisabled?: boolean;
  questionReplyDisabled?: boolean;
  resolvedQuestionAnswers?: Record<string, string>;
  onQuestionReply?: (replies: QuestionReply[]) => Promise<boolean>;
  messageListRef: RefObject<HTMLDivElement | null>;
  messageContentRef: RefObject<HTMLDivElement | null>;
  threadId: string | null;
  sessionCwd?: string;
  environmentId: string;
  creatingNewSession: boolean;
  initialHistoryLoaded: boolean;
  nextCursor: string | null;
  historyLoading: boolean;
  olderHistoryError: boolean;
  olderHistoryAutoLoadEnabled: boolean;
  timeline: TimelineItem[];
  knownAttachments: Record<string, KnownAttachment>;
  attachmentUrls: Record<string, string>;
  onRetryImages?: () => void;
  executionActive: boolean;
  progressAnimationReady: boolean;
  liveProgressItemId: string | null;
  onScroll: UIEventHandler<HTMLDivElement>;
  onLoadOlder: () => void;
  onDownloadFile: (path: string) => void;
  onReadTextFile: (path: string) => Promise<TextPreviewDocument>;
  onReadTurnDiff: (turnId: string) => Promise<TurnDiffDocument>;
  onReadVisualization: (path: string) => Promise<string>;
  onReadPreviewImage: (path: string) => Promise<string>;
};

export const ConversationTimeline = memo(function ConversationTimeline({
  onEditMessage, editDisabled,
  questionReplyDisabled = true,
  resolvedQuestionAnswers,
  onQuestionReply,
  messageListRef,
  messageContentRef,
  threadId,
  sessionCwd,
  environmentId,
  creatingNewSession,
  initialHistoryLoaded,
  nextCursor,
  historyLoading,
  olderHistoryError,
  olderHistoryAutoLoadEnabled,
  timeline,
  knownAttachments,
  attachmentUrls,
  onRetryImages,
  executionActive,
  progressAnimationReady,
  liveProgressItemId,
  onScroll,
  onLoadOlder,
  onDownloadFile,
  onReadTextFile,
  onReadTurnDiff,
  onReadVisualization,
  onReadPreviewImage,
}: ConversationTimelineProps) {
  const olderHistorySentinelRef = useRef<HTMLButtonElement | null>(null);
  const questionAnswers = useMemo(() => new Map([...timeline.flatMap((item) => (
    item.kind === 'user' && (!item.transient || item.completedAt)
      ? (item.questionReplies || []).map((reply) => [reply.questionItemId, reply.answer] as const) : []
  )), ...Object.entries(resolvedQuestionAnswers || {})]), [timeline, resolvedQuestionAnswers]);
  const resolvedItems = useMemo(() => timeline.map((item) => {
    const attachments = resolveTimelineAttachments(item, threadId, knownAttachments, environmentId);
    return {
      attachments,
      item: attachments.length && !item.attachment && !item.attachments ? { ...item, attachment: attachments[0] } : item,
    };
  }), [environmentId, knownAttachments, threadId, timeline]);
  const awaitingVisibleHistory = Boolean(
    threadId && !timeline.length && historyLoading,
  );
  useEffect(() => {
    const root = messageListRef.current;
    const sentinel = olderHistorySentinelRef.current;
    if (!root || !sentinel || !threadId || !initialHistoryLoaded || !nextCursor
      || !olderHistoryAutoLoadEnabled
      || historyLoading || olderHistoryError || typeof IntersectionObserver === 'undefined') return undefined;
    let requested = false;
    const observer = new IntersectionObserver((entries) => {
      if (!requested && entries.some((entry) => entry.isIntersecting)) {
        requested = true;
        onLoadOlder();
      }
    }, { root, rootMargin: '160px 0px 0px', threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    historyLoading, initialHistoryLoaded, messageListRef, nextCursor, olderHistoryAutoLoadEnabled,
    olderHistoryError, onLoadOlder, threadId,
  ]);

  return (
    <div className="message-list" ref={messageListRef} onScroll={onScroll}>
      <div className="message-list-content" ref={messageContentRef}>
        {threadId && initialHistoryLoaded && nextCursor && (
          <button
            ref={olderHistorySentinelRef}
            className={`load-older${historyLoading ? ' loading' : ''}${olderHistoryError ? ' failed' : ''}`}
            disabled={historyLoading}
            aria-busy={historyLoading}
            aria-live="polite"
            onClick={onLoadOlder}
          >
            {historyLoading && <span className="load-older-spinner" aria-hidden="true" />}
            <span>{historyLoading
              ? t('正在加载更早记录…', 'Loading older messages…')
              : olderHistoryError
                ? t('加载失败，点击重试', 'Loading failed. Tap to retry')
                : t('加载更早记录', 'Load older messages')}</span>
          </button>
        )}
        {awaitingVisibleHistory && (
          <div className="history-skeleton">{t('正在加载最近记录…', 'Loading recent messages…')}</div>
        )}
        {!timeline.length && !awaitingVisibleHistory && (
          <div className="empty-conversation">
            <div className="brand-mark small">C</div>
            <h2>{threadId
              ? t('这个分页暂无消息', 'No messages on this page')
              : creatingNewSession
                ? t('创建一个新会话', 'Create a new session')
                : t('选择已有会话', 'Choose an existing session')}</h2>
            <p>{threadId
              ? nextCursor
                ? t('这段记录没有可展示的消息，可点击上方按钮继续加载更早记录。', 'This range has no displayable messages. Use the button above to load earlier records.')
                : t('当前会话尚无可展示的消息。', 'This session has no displayable messages yet.')
              : creatingNewSession
                ? t('选择本机项目目录后，第一条消息将在该目录中运行。', 'Choose a local project directory; the first message will run there.')
                : t('打开左上角菜单选择会话；新会话入口也已移入菜单。', 'Open the top-left menu to choose a session or start a new one.')}</p>
          </div>
        )}
        <Suspense fallback={<div className="conversation-render-placeholder" aria-hidden="true" />}>
          {resolvedItems.map(({ item, attachments }) => item.questions ? (
            <AsyncQuestionCard
              key={`${environmentId}:${threadId}:${item.questions.map((question) => question.id).join(':')}`}
              timelineId={item.id} questions={item.questions} answers={questionAnswers}
              disabled={questionReplyDisabled} onReply={onQuestionReply}
            />
          ) : (
            <MessageBubble
              key={`${environmentId}:${threadId}:${item.id}`}
              item={item}
              sessionCwd={sessionCwd}
              onEditMessage={onEditMessage} editDisabled={editDisabled}
              active={executionActive && (item.kind === 'progress'
                ? progressAnimationReady && item.id === liveProgressItemId
                : Boolean(item.transient))}
              imageSources={attachments.map(({ path }) => attachmentUrls[path])}
              onRetryImage={onRetryImages}
              onDownloadFile={onDownloadFile}
              onReadTextFile={onReadTextFile}
              onReadTurnDiff={onReadTurnDiff}
              onReadVisualization={onReadVisualization}
              onReadPreviewImage={onReadPreviewImage}
            />
          ))}
        </Suspense>
      </div>
    </div>
  );
});
