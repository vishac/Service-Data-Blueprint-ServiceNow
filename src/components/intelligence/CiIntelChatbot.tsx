import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Send,
  Minus,
  Lock,
  Sparkles,
  Bot,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Trash2,
  GripHorizontal,
} from 'lucide-react';
import type { EnterpriseUser } from '../../types/enterprise';
import type {
  CiIntelChatResponse,
  CiIntelContextResponse,
  CiIntelOutcomeHighlight,
  CiIntelResponseMode,
} from '../../types/ciIntel';
import { askCiIntelChatbot, fetchCiIntelContext } from '../../services/api';
import { MarkdownBlock } from '../training/miniMarkdown';

interface CiIntelChatbotProps {
  open: boolean;
  onOpen: () => void;
  onMinimize: () => void;
  currentUser: EnterpriseUser;
  activeProjectId: string | null;
  workspaceView: string;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: NonNullable<CiIntelChatResponse['reply']>;
  error?: string;
}

interface Point {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

const MAX_RETAINED_CHATS = 10;
const MAX_RETAINED_MESSAGES = MAX_RETAINED_CHATS * 2; // 10 chats + 10 responses
const VIEWPORT_MARGIN = 16;
const PILL_WIDTH = 148;
const PILL_HEIGHT = 44;
const MIN_WIN_WIDTH = 340;
const MIN_WIN_HEIGHT = 380;
const MAX_WIN_WIDTH = 920;
const MAX_WIN_HEIGHT = 860;

const PILL_POS_KEY = 'ci-intel:pill-pos:v1';
const WIN_SIZE_KEY = 'ci-intel:win-size:v1';

const MODE_LABELS: Record<CiIntelResponseMode, { label: string; toneClass: string }> = {
  deterministic_project: {
    label: 'Deterministic Project Query',
    toneClass: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]',
  },
  deterministic_business_outcomes: {
    label: 'Deterministic Business Outcomes',
    toneClass: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]',
  },
  grounded_ai_analysis: {
    label: 'Grounded AI Business Analysis',
    toneClass: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]',
  },
  rbac_restricted: {
    label: 'RBAC Restricted',
    toneClass: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
  },
  out_of_scope: {
    label: 'App-Scoped Guardrail',
    toneClass: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  },
  insufficient_data: {
    label: 'Insufficient Data',
    toneClass: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  },
};

function historyStorageKey(userId: string, role: string): string {
  return `ci-intel:history:v1:${userId}:${role}`;
}

export function trimRetainedMessages(entries: ChatEntry[]): ChatEntry[] {
  if (entries.length <= MAX_RETAINED_MESSAGES) return entries;
  const sliced = entries.slice(-MAX_RETAINED_MESSAGES);
  // Keep user-turn boundary clean if slice starts on an assistant message
  if (sliced.length > 0 && sliced[0].role === 'assistant') {
    return sliced.slice(1);
  }
  return sliced;
}

function loadRetainedMessages(userId: string, role: string): ChatEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(historyStorageKey(userId, role));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is ChatEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string',
    );
    return trimRetainedMessages(valid);
  } catch {
    return [];
  }
}

function saveRetainedMessages(userId: string, role: string, entries: ChatEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = trimRetainedMessages(entries);
    if (trimmed.length === 0) {
      window.localStorage.removeItem(historyStorageKey(userId, role));
    } else {
      window.localStorage.setItem(historyStorageKey(userId, role), JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function getBottomClearance(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return VIEWPORT_MARGIN;
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--demo-banner-h').trim();
  const parsed = Number.parseFloat(raw);
  return VIEWPORT_MARGIN + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
}

function getEffectiveViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width ?? window.innerWidth),
    height: Math.round(vv?.height ?? window.innerHeight),
  };
}

function clampPillPosition(pos: Point): Point {
  if (typeof window === 'undefined') return pos;
  const vp = getEffectiveViewport();
  const bottomClear = getBottomClearance();
  return {
    x: clamp(pos.x, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.width - PILL_WIDTH - VIEWPORT_MARGIN)),
    y: clamp(pos.y, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.height - PILL_HEIGHT - bottomClear)),
  };
}

function defaultPillPosition(): Point {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  const vp = getEffectiveViewport();
  const bottomClear = getBottomClearance();
  return clampPillPosition({
    x: vp.width - PILL_WIDTH - 20,
    y: vp.height - PILL_HEIGHT - bottomClear,
  });
}

function loadSavedPillPosition(): Point {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  try {
    const raw = window.localStorage.getItem(PILL_POS_KEY);
    if (!raw) return defaultPillPosition();
    const parsed = JSON.parse(raw) as Partial<Point>;
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return clampPillPosition({ x: parsed.x, y: parsed.y });
    }
  } catch {
    // Ignore malformed JSON
  }
  return defaultPillPosition();
}

function clampWindowSize(size: Size): Size {
  if (typeof window === 'undefined') return size;
  const vp = getEffectiveViewport();
  const bottomClear = getBottomClearance();
  const maxW = Math.max(MIN_WIN_WIDTH, Math.min(MAX_WIN_WIDTH, vp.width - VIEWPORT_MARGIN * 2));
  const maxH = Math.max(280, Math.min(MAX_WIN_HEIGHT, vp.height - VIEWPORT_MARGIN - bottomClear));
  return {
    width: clamp(size.width, Math.min(MIN_WIN_WIDTH, maxW), maxW),
    height: clamp(size.height, Math.min(MIN_WIN_HEIGHT, maxH), maxH),
  };
}

function loadSavedWindowSize(): Size {
  const fallback = clampWindowSize({ width: 440, height: 580 });
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(WIN_SIZE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Size>;
    if (
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.height)
    ) {
      return clampWindowSize({ width: parsed.width, height: parsed.height });
    }
  } catch {
    // Ignore malformed JSON
  }
  return fallback;
}

function anchorWindowNearPill(pillPos: Point, size: Size): Point {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  const vp = getEffectiveViewport();
  const bottomClear = getBottomClearance();
  // Align right & bottom edges with pill when possible, clamped safely inside viewport
  const desiredX = pillPos.x + PILL_WIDTH - size.width;
  const desiredY = pillPos.y + PILL_HEIGHT - size.height;
  return {
    x: clamp(desiredX, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.width - size.width - VIEWPORT_MARGIN)),
    y: clamp(desiredY, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.height - size.height - bottomClear)),
  };
}

function outcomeIcon(status: CiIntelOutcomeHighlight['status']) {
  if (status === 'act') return <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-danger-text)] shrink-0" />;
  if (status === 'ok') return <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-success-text)] shrink-0" />;
  if (status === 'watch') return <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-warning-text)] shrink-0" />;
  return <HelpCircle className="w-3.5 h-3.5 text-[var(--color-text-secondary)] shrink-0" />;
}

export const CiIntelChatbot: React.FC<CiIntelChatbotProps> = ({
  open,
  onOpen,
  onMinimize,
  currentUser,
  activeProjectId,
  workspaceView,
}) => {
  const [context, setContext] = useState<CiIntelContextResponse | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>(() =>
    loadRetainedMessages(currentUser.id, currentUser.role),
  );
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [preferDeterministicOnly, setPreferDeterministicOnly] = useState(false);

  // Floating pill position (explicitly remembered across minimize/open cycles)
  const [pillPos, setPillPos] = useState<Point>(() => loadSavedPillPosition());
  // Floating standard window size & position
  const [winSize, setWinSize] = useState<Size>(() => loadSavedWindowSize());
  const [winPos, setWinPos] = useState<Point>(() => anchorWindowNearPill(loadSavedPillPosition(), loadSavedWindowSize()));

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Persist chat retention (~10 chats and responses per user+role)
  useEffect(() => {
    saveRetainedMessages(currentUser.id, currentUser.role, messages);
  }, [currentUser.id, currentUser.role, messages]);

  // Reload retained history when switching authenticated user or role
  useEffect(() => {
    setMessages(loadRetainedMessages(currentUser.id, currentUser.role));
  }, [currentUser.id, currentUser.role]);

  // Anchor open window cleanly around remembered pill location whenever restored from minimized pill
  useEffect(() => {
    if (open) {
      const clampedSize = clampWindowSize(winSize);
      setWinSize(clampedSize);
      setWinPos(anchorWindowNearPill(pillPos, clampedSize));
      setTimeout(() => inputRef.current?.focus(), 60);
    }
    // Only re-anchor on open transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep pill & window inside viewport on browser resize / zoom
  useEffect(() => {
    const handleResize = () => {
      const vp = getEffectiveViewport();
      const bottomClear = getBottomClearance();
      setPillPos((prev) => clampPillPosition(prev));
      setWinSize((prev) => {
        const nextSize = clampWindowSize(prev);
        setWinPos((pos) => ({
          x: clamp(pos.x, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.width - nextSize.width - VIEWPORT_MARGIN)),
          y: clamp(pos.y, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.height - nextSize.height - bottomClear)),
        }));
        return nextSize;
      });
    };
    window.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
    };
  }, []);

  // Load RBAC context when window is open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingContext(true);
    fetchCiIntelContext(activeProjectId)
      .then((data) => {
        if (!cancelled && data) setContext(data);
      })
      .finally(() => {
        if (!cancelled) setLoadingContext(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeProjectId, currentUser.id, currentUser.role]);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, messages.length, sending]);

  // Save pill position helper
  const persistPillPos = useCallback((next: Point) => {
    const clamped = clampPillPosition(next);
    setPillPos(clamped);
    try {
      window.localStorage.setItem(PILL_POS_KEY, JSON.stringify(clamped));
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Dragging the minimized floating pill
  const handlePillPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origPos = { ...pillPos };
    let moved = false;
    let latestPos = origPos;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) >= 5) moved = true;
      if (moved) {
        latestPos = clampPillPosition({ x: origPos.x + dx, y: origPos.y + dy });
        setPillPos(latestPos);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        persistPillPos(latestPos);
      } else {
        onOpen();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Dragging the open window by its header (does NOT overwrite pillPos so Minimize returns pill to its remembered spot)
  const handleWindowDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origPos = { ...winPos };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setWinPos({
        x: clamp(origPos.x + dx, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerWidth - winSize.width - VIEWPORT_MARGIN)),
        y: clamp(origPos.y + dy, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, window.innerHeight - winSize.height - VIEWPORT_MARGIN)),
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Multi-edge / corner resizing for the standard floating window
  type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
  const startResize = (dir: ResizeDirection) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const startPos = { ...winPos };
    const startSize = { ...winSize };
    let latestSize = startSize;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      let nextX = startPos.x;
      let nextY = startPos.y;
      let nextW = startSize.width;
      let nextH = startSize.height;

      const maxW = Math.max(MIN_WIN_WIDTH, Math.min(MAX_WIN_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2));
      const maxH = Math.max(MIN_WIN_HEIGHT, Math.min(MAX_WIN_HEIGHT, window.innerHeight - VIEWPORT_MARGIN * 2));

      if (dir.includes('w')) {
        const rightEdge = startPos.x + startSize.width;
        const proposedW = clamp(startSize.width - dx, MIN_WIN_WIDTH, Math.min(maxW, rightEdge - VIEWPORT_MARGIN));
        nextW = proposedW;
        nextX = rightEdge - proposedW;
      } else if (dir.includes('e')) {
        nextW = clamp(startSize.width + dx, MIN_WIN_WIDTH, Math.min(maxW, window.innerWidth - startPos.x - VIEWPORT_MARGIN));
      }

      if (dir.includes('n')) {
        const bottomEdge = startPos.y + startSize.height;
        const proposedH = clamp(startSize.height - dy, MIN_WIN_HEIGHT, Math.min(maxH, bottomEdge - VIEWPORT_MARGIN));
        nextH = proposedH;
        nextY = bottomEdge - proposedH;
      } else if (dir.includes('s')) {
        nextH = clamp(startSize.height + dy, MIN_WIN_HEIGHT, Math.min(maxH, window.innerHeight - startPos.y - VIEWPORT_MARGIN));
      }

      latestSize = { width: nextW, height: nextH };
      setWinPos({ x: nextX, y: nextY });
      setWinSize(latestSize);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try {
        window.localStorage.setItem(WIN_SIZE_KEY, JSON.stringify(latestSize));
      } catch {
        // Ignore storage errors
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const clearChats = () => {
    setMessages([]);
    saveRetainedMessages(currentUser.id, currentUser.role, []);
  };

  const sendQuestion = async (rawPrompt?: string) => {
    const q = (rawPrompt ?? input).trim();
    if (!q || sending) return;

    const userMsg: ChatEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: q,
    };

    const nextHistory = trimRetainedMessages([...messages, userMsg])
      .slice(-6)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    setMessages((prev) => trimRetainedMessages([...prev, userMsg]));
    if (!rawPrompt) setInput('');
    setSending(true);

    try {
      const res = await askCiIntelChatbot({
        question: q,
        activeProjectId,
        workspaceView,
        preferDeterministicOnly,
        history: nextHistory,
      });

      if (res.scope && context) {
        setContext({ ...context, scope: res.scope });
      }

      if (!res.success || !res.reply) {
        setMessages((prev) =>
          trimRetainedMessages([
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              content: res.message || 'Unable to process request.',
              error: res.message || 'CI Intel request failed.',
            },
          ]),
        );
      } else {
        setMessages((prev) =>
          trimRetainedMessages([
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              content: res.reply!.answerMarkdown,
              meta: res.reply,
            },
          ]),
        );
      }
    } catch (err: any) {
      setMessages((prev) =>
        trimRetainedMessages([
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: err?.message || 'Connection error calling CI Intel.',
            error: err?.message || 'Connection error.',
          },
        ]),
      );
    } finally {
      setSending(false);
    }
  };

  // -------------------------------------------------------
  // MINIMIZED STATE: Draggable Floating Pill (Remembered Position)
  // -------------------------------------------------------
  if (!open) {
    const chatCount = messages.filter((m) => m.role === 'user').length;
    return (
      <button
        type="button"
        onPointerDown={handlePillPointerDown}
        style={{
          left: `${pillPos.x}px`,
          top: `${pillPos.y}px`,
          width: `${PILL_WIDTH}px`,
          height: `${PILL_HEIGHT}px`,
          touchAction: 'none',
        }}
        title="Open CI Intel (drag to reposition pill)"
        aria-label="Open CI Intel chatbot pill"
        className="fixed z-50 rounded-full ui-btn-primary px-4 flex items-center justify-center gap-2 shadow-xl cursor-grab active:cursor-grabbing select-none"
      >
        <Bot className="w-4 h-4 shrink-0" />
        <span className="text-xs font-bold tracking-tight whitespace-nowrap">CI Intel</span>
        {chatCount > 0 && (
          <span
            className="text-[10px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded-full bg-white/20 text-white leading-none"
            title={`${chatCount} retained chat(s)`}
          >
            {chatCount}
          </span>
        )}
      </button>
    );
  }

  // -------------------------------------------------------
  // EXPANDED STATE: Resizable, Draggable Standard Floating Window
  // -------------------------------------------------------
  const scope = context?.scope;
  const canToggleAi = Boolean(scope?.canRunExternalAi && scope?.externalAiEnabledByServer);
  const retainedChatCount = messages.filter((m) => m.role === 'user').length;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label="CI Intel Assistant Window"
      style={{
        left: `${winPos.x}px`,
        top: `${winPos.y}px`,
        width: `${winSize.width}px`,
        height: `${winSize.height}px`,
      }}
      className="fixed z-50 flex flex-col rounded-2xl bg-[var(--color-bg-canvas)] border border-[var(--color-border-strong)] shadow-2xl overflow-hidden"
    >
      {/* Interactive Edge & Corner Resize Handles */}
      <div
        onPointerDown={startResize('nw')}
        className="absolute top-0 left-0 w-3.5 h-3.5 cursor-nwse-resize z-30"
        title="Resize window"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('ne')}
        className="absolute top-0 right-0 w-3.5 h-3.5 cursor-nesw-resize z-30"
        title="Resize window"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('sw')}
        className="absolute bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize z-30"
        title="Resize window"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('se')}
        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-30 flex items-end justify-end p-0.5"
        title="Resize window"
        aria-hidden="true"
      >
        <span className="w-2 h-2 border-r-2 border-b-2 border-[var(--color-border-strong)] rounded-br-[2px]" />
      </div>
      <div
        onPointerDown={startResize('n')}
        className="absolute top-0 left-4 right-4 h-1.5 cursor-ns-resize z-20"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('s')}
        className="absolute bottom-0 left-4 right-4 h-1.5 cursor-ns-resize z-20"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('w')}
        className="absolute left-0 top-4 bottom-4 w-1.5 cursor-ew-resize z-20"
        aria-hidden="true"
      />
      <div
        onPointerDown={startResize('e')}
        className="absolute right-0 top-4 bottom-4 w-1.5 cursor-ew-resize z-20"
        aria-hidden="true"
      />

      {/* Draggable Window Title Bar */}
      <header
        onPointerDown={handleWindowDragStart}
        style={{ touchAction: 'none' }}
        className="px-3.5 py-2.5 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] flex items-center justify-between gap-2 shrink-0 cursor-move select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-xs font-bold text-[var(--color-text-primary)] tracking-tight">
                CI Intel
              </h2>
              <span className="text-[10px] font-mono tabular-nums text-[var(--color-text-secondary)]">
                · {retainedChatCount}/{MAX_RETAINED_CHATS} chats
              </span>
            </div>
            <p className="text-[10px] text-[var(--color-text-secondary)] truncate">
              RBAC Deterministic & Business Outcomes
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[var(--color-text-disabled)] mr-1 hidden sm:block" aria-hidden="true" />
          <button
            type="button"
            onClick={clearChats}
            disabled={messages.length === 0 || sending}
            title="Clear chat history"
            aria-label="Clear chat history"
            className="ui-btn-secondary px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize to floating pill"
            aria-label="Minimize to floating pill"
            className="ui-btn-secondary p-1.5 rounded-lg"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* RBAC Scope & Trust Strip */}
      <div className="px-3.5 py-2 bg-[var(--color-bg-surface)] border-b border-[var(--color-border-default)] space-y-1.5 text-[11px] shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-[var(--color-text-primary)] font-semibold min-w-0">
            <Lock className="w-3 h-3 text-[var(--color-action-primary)] shrink-0" />
            <span className="truncate">{scope ? scope.roleLabel : currentUser.role}</span>
            <span className="text-[var(--color-text-secondary)] font-normal shrink-0">
              ·{' '}
              {loadingContext
                ? 'Scoping...'
                : scope
                  ? `${scope.accessibleProjectCount} project(s)`
                  : 'Scoped'}
            </span>
            {scope?.activeProjectCode && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-info-bg)] text-[var(--color-info-text)] shrink-0">
                {scope.activeProjectCode}
              </span>
            )}
          </div>

          {canToggleAi ? (
            <button
              type="button"
              onClick={() => setPreferDeterministicOnly((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] text-[10px] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
              title="Toggle between deterministic server computation and grounded AI business-outcome synthesis"
            >
              <Sparkles className="w-3 h-3 text-[var(--color-action-primary)]" />
              <span>{preferDeterministicOnly ? 'Deterministic Only' : 'Deterministic + Grounded AI'}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--color-text-secondary)]">
              <ShieldCheck className="w-3 h-3 text-[var(--color-action-primary)]" />
              <span>Deterministic</span>
            </span>
          )}
        </div>

        {context?.dataTrust && (
          <div className="text-[10px] text-[var(--color-text-secondary)] flex items-center justify-between gap-2">
            <span className="truncate">{context.dataTrust.message}</span>
            <span className="font-mono tabular-nums shrink-0 text-[var(--color-text-primary)]">
              {context.dataTrust.totalCis} CIs
            </span>
          </div>
        )}
      </div>

      {/* Message Thread */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {messages.length === 0 && (
          <div className="ui-surface rounded-xl p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-[var(--color-text-primary)]">
              Ask CI Intel about your workspace
            </div>
            <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
              Retains your last {MAX_RETAINED_CHATS} chats & responses locally for this role ({scope?.roleLabel || currentUser.role}).
              Drag window edges or corners to resize.
            </p>

            {context?.suggestedPrompts && (
              <div className="grid grid-cols-1 gap-1.5 pt-1">
                {context.suggestedPrompts.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => void sendQuestion(sp.prompt)}
                    className="ui-interactive text-left rounded-lg px-2.5 py-2 text-xs"
                  >
                    <div className="font-semibold text-[var(--color-text-primary)]">{sp.label}</div>
                    <div className="text-[11px] text-[var(--color-text-secondary)] mt-0.5 line-clamp-2">
                      {sp.prompt}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            {m.role === 'user' ? (
              <div className="max-w-[88%] rounded-xl px-3 py-2 text-xs font-medium bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm">
                {m.content}
              </div>
            ) : (
              <div className="w-full ui-surface rounded-xl p-3.5 space-y-2.5">
                {m.meta && (
                  <div className="flex items-center justify-between gap-2 flex-wrap pb-1.5 border-b border-[var(--color-border-default)]">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        MODE_LABELS[m.meta.mode]?.toneClass || ''
                      }`}
                    >
                      {MODE_LABELS[m.meta.mode]?.label || m.meta.mode}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                      {m.meta.engineUsed === 'deterministic_plus_ai' ? 'RBAC + AI Synthesis' : 'Deterministic'}
                    </span>
                  </div>
                )}

                {m.meta?.rbacNotice && (
                  <div className="rounded-lg px-2.5 py-1.5 text-[11px] bg-[var(--color-info-bg)] text-[var(--color-info-text)] flex items-start gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{m.meta.rbacNotice}</span>
                  </div>
                )}

                {m.error ? (
                  <div className="rounded-lg px-2.5 py-2 text-xs bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
                    {m.error}
                  </div>
                ) : (
                  <div className="text-xs select-text [&>h4]:mt-2.5 [&>h4]:mb-1 [&>p]:my-1.5 [&>ul]:my-1.5 [&>ol]:my-1.5">
                    <MarkdownBlock markdown={m.content} />
                  </div>
                )}

                {m.meta && m.meta.outcomeHighlights.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-[var(--color-border-default)]">
                    {m.meta.outcomeHighlights.map((h) => (
                      <div
                        key={h.area}
                        className="rounded-lg p-2 bg-[var(--color-bg-canvas)] border border-[var(--color-border-default)]"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="flex items-center gap-1 text-[10px] font-bold text-[var(--color-text-primary)]">
                            {outcomeIcon(h.status)}
                            {h.area}
                          </span>
                          {h.metric && (
                            <span className="text-[10px] font-mono tabular-nums font-bold text-[var(--color-text-primary)]">
                              {h.metric}
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-[var(--color-text-secondary)] mt-0.5 line-clamp-2">
                          {h.headline}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {m.meta && m.meta.citations.length > 0 && (
                  <div className="pt-2 border-t border-[var(--color-border-default)] space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
                      Verified Sources
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {m.meta.citations.map((c, idx) => (
                        <span
                          key={`${c.sourceType}-${idx}`}
                          className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[var(--color-text-primary)] tabular-nums"
                        >
                          <span className="font-semibold">{c.label}:</span>
                          <span className="text-[var(--color-text-secondary)]">{c.value}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {m.meta && m.meta.suggestedFollowUps.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {m.meta.suggestedFollowUps.map((f, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void sendQuestion(f)}
                        disabled={sending}
                        className="ui-btn-secondary text-[10px] px-2 py-1 rounded-lg text-left"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                )}

                {m.meta?.confidenceNotice && (
                  <div className="text-[10px] text-[var(--color-text-secondary)]">
                    {m.meta.confidenceNotice}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="ui-surface rounded-xl p-3 text-xs text-[var(--color-text-secondary)] flex items-center gap-2">
            <Bot className="w-4 h-4 text-[var(--color-action-primary)] animate-pulse" />
            <span>Evaluating RBAC-scoped telemetry and business outcomes...</span>
          </div>
        )}

        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion();
        }}
        className="p-2.5 bg-[var(--color-bg-surface)] border-t border-[var(--color-border-default)] shrink-0 space-y-1.5"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendQuestion();
              }
            }}
            placeholder="Ask about authorized projects, CMDB/CSDM gaps, ROI, or business outcomes..."
            className="ui-input flex-1 rounded-xl px-2.5 py-2 text-xs resize-none"
            maxLength={2000}
            aria-label="Ask CI Intel a question"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="ui-btn-primary px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>
        </div>
        <div className="flex items-center justify-between text-[10px] text-[var(--color-text-secondary)] px-0.5">
          <span>Scoped to CI Compass & RBAC · Retains {MAX_RETAINED_CHATS} chats</span>
          <span className="tabular-nums">{input.length}/2000</span>
        </div>
      </form>
    </section>
  );
};
