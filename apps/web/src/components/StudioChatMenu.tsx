'use client';

import { useEffect, useRef, useState } from 'react';

export type SavedChat = { id: string; title: string; gameId: string | null; updatedAt: string };

export function StudioChatMenu({ threadId, disabled }: { threadId: string | null; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<SavedChat[]>([]);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setEditingId(null);
        setDraftTitle('');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (editingId) {
        setEditingId(null);
        setDraftTitle('');
        return;
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, editingId]);

  async function load(page: number) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/studio/thread?page=${page}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load your chats.');
      const { data } = await res.json() as { data: { threads: SavedChat[]; nextPage: number | null } };
      setRows((prev) => page === 0 ? data.threads : [...new Map([...prev, ...data.threads].map((row) => [row.id, row])).values()]);
      setNextPage(data.nextPage);
    } catch {
      setError('Could not load your chats.');
    } finally { setBusy(false); }
  }

  async function removeChat(targetId: string) {
    if (!targetId || busy || disabled || !window.confirm('Delete this chat and its messages? Any posted game will stay published.')) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/studio/thread?threadId=${encodeURIComponent(targetId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete chat.');
      if (targetId === threadId) {
        window.location.assign('/studio');
        return;
      }
      setRows((prev) => prev.filter((row) => row.id !== targetId));
      if (editingId === targetId) {
        setEditingId(null);
        setDraftTitle('');
      }
    } catch {
      setError('Could not delete chat. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submitRename(targetId: string) {
    const trimmed = draftTitle.trim();
    if (!trimmed || busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/studio/thread', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ threadId: targetId, title: trimmed }),
      });
      if (!res.ok) throw new Error('Could not rename chat.');
      const { data } = await res.json() as { data: { id: string; title: string } };
      setRows((prev) => prev.map((row) => (row.id === targetId ? { ...row, title: data.title } : row)));
      setEditingId(null);
      setDraftTitle('');
    } catch {
      setError('Could not rename chat. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function copySessionId(id: string) {
    try {
      await navigator.clipboard?.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // Clipboard may be unavailable in insecure contexts; ID remains selectable inline.
    }
  }

  return (
    <div ref={menuRef} className="relative">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void load(0); }}
        className="min-h-11 px-2 text-xs text-neutral-300 hover:text-white">Chat history</button>
      {open ? (
        <section aria-label="Saved chats" className="absolute right-0 top-full z-30 w-[min(27rem,92vw)] rounded-xl border border-neutral-700 bg-neutral-900 p-2 text-sm shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-700 px-2 pb-1">
            <button type="button" disabled={disabled} onClick={() => window.location.assign('/studio')}
              className="min-h-11 px-2 font-medium text-indigo-300 disabled:opacity-40">New chat</button>
            {threadId ? <button type="button" disabled={busy || disabled} onClick={() => void removeChat(threadId)}
              className="min-h-11 px-2 text-red-300 disabled:opacity-40">Delete current</button> : null}
          </div>
          {error ? <div role="alert" className="px-2 py-2 text-xs text-red-300">{error}{' '}
            <button type="button" onClick={() => void load(0)} className="underline">Refresh chats</button></div> : null}
          {disabled ? <p className="px-2 py-2 text-xs text-neutral-400">Finish or stop the current request before switching chats.</p> : null}
          <ul className="max-h-[52dvh] overflow-y-auto py-1 space-y-1">
            {rows.map((row) => {
              const isEditing = editingId === row.id;
              const isCurrent = threadId === row.id;
              return (
                <li
                  key={row.id}
                  className={`rounded-lg px-2.5 py-2 transition-colors ${isCurrent ? 'bg-neutral-800' : 'hover:bg-neutral-800/70'}`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => { e.preventDefault(); void submitRename(row.id); }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        maxLength={80}
                        autoFocus
                        aria-label={`Rename ${row.title}`}
                        className="min-w-0 flex-1 rounded-md border border-neutral-600 bg-neutral-950 px-2 py-1 text-xs text-white focus:border-indigo-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy || disabled || !draftTitle.trim()}
                        className="rounded px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-neutral-700 disabled:opacity-40"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditingId(null); setDraftTitle(''); }}
                        className="rounded px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-700 hover:text-white"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      {disabled ? (
                        <span className="min-w-0 flex-1 truncate pt-0.5 text-neutral-500">{row.title}</span>
                      ) : (
                        <a
                          href={`/studio?thread=${encodeURIComponent(row.id)}`}
                          aria-current={isCurrent ? 'page' : undefined}
                          onClick={() => setOpen(false)}
                          className="min-w-0 flex-1 truncate pt-0.5 font-medium text-neutral-100 hover:text-white"
                        >
                          {row.title}
                        </a>
                      )}
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy || disabled}
                          aria-label={`Rename chat ${row.title}`}
                          onClick={() => { setEditingId(row.id); setDraftTitle(row.title); }}
                          className="rounded px-1.5 py-0.5 text-[11px] text-neutral-300 hover:bg-neutral-700 hover:text-white disabled:opacity-40"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          disabled={busy || disabled}
                          aria-label={`Delete chat ${row.title}`}
                          onClick={() => void removeChat(row.id)}
                          className="rounded px-1.5 py-0.5 text-[11px] text-red-300 hover:bg-red-950/60 hover:text-red-200 disabled:opacity-40"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-neutral-400">
                    <span className="min-w-0 select-all truncate font-mono" title={row.id}>
                      session_id: {row.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copySessionId(row.id)}
                      className="shrink-0 rounded px-1 py-0.5 text-[10px] text-neutral-400 hover:bg-neutral-700 hover:text-white"
                    >
                      {copiedId === row.id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {busy ? <p className="px-2 py-2 text-xs text-neutral-400">Loading…</p> : null}
          {!busy && !error && rows.length === 0 ? <p className="px-2 py-2 text-xs text-neutral-400">No saved chats yet.</p> : null}
          {nextPage !== null && !busy ? <button type="button" onClick={() => void load(nextPage)} className="min-h-11 px-2 text-indigo-300">Older chats</button> : null}
        </section>
      ) : null}
    </div>
  );
}
