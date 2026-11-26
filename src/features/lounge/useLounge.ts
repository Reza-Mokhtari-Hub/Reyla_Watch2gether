import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiHttpError,
  deleteLoungeMessageApi,
  fetchLoungeDelta,
  fetchLoungeMessagesPage,
  patchLoungeMessage,
  postLoungeMessage,
  postLoungeRead,
  toggleLoungeReactionApi,
  type LoungeMessage,
} from '../../net/phase3Api';
import { useAppStore } from '../../store';
import { useI18n } from '../../i18n';

function refreshReplySnippets(list: LoungeMessage[]): LoungeMessage[] {
  const byId = new Map<string, LoungeMessage>();
  for (const m of list) byId.set(m.id, m);

  return list.map((m) => {
    if (!m.replyToId) return m;
    const parent = byId.get(m.replyToId);
    if (!parent) return m;
    return {
      ...m,
      replyTo: {
        id: parent.id,
        senderId: parent.senderId,
        body: parent.deletedAt ? '' : parent.body,
        isSpoiler: parent.deletedAt ? false : parent.isSpoiler,
        deleted: Boolean(parent.deletedAt),
      },
    };
  });
}

function mergeMessages(existing: LoungeMessage[], incoming: LoungeMessage[]): LoungeMessage[] {
  if (incoming.length === 0) return existing;
  const map = new Map<string, LoungeMessage>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  const sorted = Array.from(map.values()).sort((a, b) =>
    a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id.localeCompare(b.id)
  );
  return refreshReplySnippets(sorted);
}

export function useLounge() {
  const { t } = useI18n();
  const { myProfile, setLoungeSummaryState, setToastError } = useAppStore();

  const [messages, setMessages] = useState<LoungeMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [partnerLastReadAt, setPartnerLastReadAt] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');

  const latestUpdatedAtRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const messagesRef = useRef<LoungeMessage[]>([]);
  messagesRef.current = messages;

  const myProfileId = myProfile?.id;

  const markLatestAsRead = useCallback(
    async (list: LoungeMessage[], unreadHint: number) => {
      if (!myProfileId || document.visibilityState !== 'visible') return;
      if (unreadHint <= 0 && list.length === 0) return;
      const latestMsg = list[list.length - 1];
      if (!latestMsg) return;
      try {
        const res = await postLoungeRead(latestMsg.id);
        setLoungeSummaryState(res.unreadCount, {
          id: latestMsg.id,
          senderId: latestMsg.senderId,
          body: latestMsg.body,
          isSpoiler: latestMsg.isSpoiler,
          deletedAt: latestMsg.deletedAt,
          createdAt: latestMsg.createdAt,
        });
      } catch {
        // Non-fatal
      }
    },
    [myProfileId, setLoungeSummaryState]
  );

  const loadInitial = useCallback(
    async (qText: string, signal?: AbortSignal) => {
      setLoading(true);
      try {
        const page = await fetchLoungeMessagesPage({ limit: 40, q: qText, signal });
        setMessages(page.messages);
        setHasMore(page.hasMore);
        setNextCursor(page.nextCursor);
        setPartnerLastReadAt(page.partnerLastReadAt);
        latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, page.latestUpdatedAt);
        setLoungeSummaryState(page.unreadCount, page.lastMessage);

        if (!qText.trim() && page.unreadCount > 0) {
          void markLatestAsRead(page.messages, page.unreadCount);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setToastError(err instanceof ApiHttpError && err.status === 429 ? t('loungeRateLimitError') : null);
        }
      } finally {
        setLoading(false);
      }
    },
    [markLatestAsRead, setLoungeSummaryState, setToastError, t]
  );

  // Initial load + search debounce
  useEffect(() => {
    const controller = new AbortController();
    const delay = searchQuery.trim() ? 240 : 0;
    const timer = setTimeout(() => {
      void loadInitial(searchQuery, controller.signal);
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, loadInitial]);

  // Incremental delta sync (?since=) only when tab visible & not searching
  const syncDelta = useCallback(async () => {
    if (pollInFlightRef.current) return;
    if (document.visibilityState !== 'visible') return;
    if (searchQuery.trim()) return;

    pollInFlightRef.current = true;
    try {
      const delta = await fetchLoungeDelta(latestUpdatedAtRef.current);
      setPartnerLastReadAt(delta.partnerLastReadAt);
      if (delta.latestUpdatedAt > latestUpdatedAtRef.current) {
        latestUpdatedAtRef.current = delta.latestUpdatedAt;
      }

      if (delta.deltaMessages.length > 0) {
        const merged = mergeMessages(messagesRef.current, delta.deltaMessages);
        setMessages(merged);
        setLoungeSummaryState(delta.unreadCount, delta.lastMessage);
        if (delta.unreadCount > 0) {
          void markLatestAsRead(merged, delta.unreadCount);
        }
      } else {
        setLoungeSummaryState(delta.unreadCount, delta.lastMessage);
      }
    } catch {
      // Silent retry on next interval
    } finally {
      pollInFlightRef.current = false;
    }
  }, [searchQuery, markLatestAsRead, setLoungeSummaryState]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncDelta();
      }
    }, 3500);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncDelta();
      }
    };

    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
    };
  }, [syncDelta]);

  const loadOlder = useCallback(async () => {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchLoungeMessagesPage({
        cursor: nextCursor,
        limit: 40,
        q: searchQuery,
      });
      setMessages((prev) => mergeMessages(page.messages, prev));
      setHasMore(page.hasMore);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingOlder(false);
    }
  }, [nextCursor, loadingOlder, searchQuery]);

  const sendMessage = useCallback(
    async (input: { body: string; replyToId?: string | null; isSpoiler?: boolean }) => {
      setSending(true);
      try {
        const msg = await postLoungeMessage(input);
        latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, msg.updatedAt);
        setMessages((prev) => mergeMessages(prev, [msg]));
        setLoungeSummaryState(0, msg);
        return msg;
      } catch (err: any) {
        if (err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
        throw err;
      } finally {
        setSending(false);
      }
    },
    [setLoungeSummaryState, setToastError, t]
  );

  const editMessage = useCallback(
    async (id: string, input: { body?: string; isSpoiler?: boolean }) => {
      try {
        const msg = await patchLoungeMessage(id, input);
        latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, msg.updatedAt);
        setMessages((prev) => mergeMessages(prev, [msg]));
        return msg;
      } catch (err: any) {
        if (err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
        throw err;
      }
    },
    [setToastError, t]
  );

  const deleteMessage = useCallback(
    async (id: string) => {
      const msg = await deleteLoungeMessageApi(id);
      latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, msg.updatedAt);
      setMessages((prev) => mergeMessages(prev, [msg]));
      return msg;
    },
    []
  );

  const toggleReaction = useCallback(
    async (id: string, emoji: string) => {
      try {
        const msg = await toggleLoungeReactionApi(id, emoji);
        latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, msg.updatedAt);
        setMessages((prev) => mergeMessages(prev, [msg]));
        return msg;
      } catch (err: any) {
        if (err instanceof ApiHttpError && err.status === 429) {
          setToastError(t('loungeRateLimitError'));
        }
        throw err;
      }
    },
    [setToastError, t]
  );

  return {
    messages,
    loading,
    loadingOlder,
    sending,
    hasMore,
    partnerLastReadAt,
    searchQuery,
    setSearchQuery,
    loadOlder,
    sendMessage,
    editMessage,
    deleteMessage,
    toggleReaction,
  };
}
