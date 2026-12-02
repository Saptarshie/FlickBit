'use client';

import { useState } from 'react';

export type SavedChat = { id: string; title: string; gameId: string | null; updatedAt: string };

export function StudioChatMenu({ threadId, disabled }: { threadId: string | null; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<SavedChat[]>([]);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function removeChat() {
    if (!threadId || busy || disabled || !window.confirm('Delete this chat and its messages? Any posted game will stay published.')) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/studio/thread?threadId=${encodeURIComponent(threadId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete chat.');
      window.location.assign('/studio');
    } catch {
      setError('Could not delete chat. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void load(0); }}
        className="min-h-11 px-2 text-xs text-neutral-300 hover:text-white">Chat history</button>
      {open ? (
        <section aria-label="Saved chats" className="absolute right-0 top-full z-30 w-[min(20rem,85vw)] rounded-xl border border-neutral-700 bg-neutral-900 p-2 text-sm shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-700 px-2 pb-1">
            <button type="button" disabled={disabled} onClick={() => window.location.assign('/studio')}
              className="min-h-11 px-2 font-medium text-indigo-300 disabled:opacity-40">New chat</button>
            {threadId ? <button type="button" disabled={busy || disabled} onClick={() => void removeChat()}
              className="min-h-11 px-2 text-red-300 disabled:opacity-40">Delete chat</button> : null}
          </div>
          {error ? <div role="alert" className="px-2 py-2 text-xs text-red-300">{error}{' '}
            <button type="button" onClick={() => void load(0)} className="underline">Refresh chats</button></div> : null}
          {disabled ? <p className="px-2 py-2 text-xs text-neutral-400">Finish or stop the current request before switching chats.</p> : null}
          <ul className="max-h-[42dvh] overflow-y-auto py-1">
            {rows.map((row) => (
              <li key={row.id}>
                {disabled ? <span className="block truncate px-3 py-3 text-neutral-500">{row.title}</span> : (
                  <a href={`/studio?thread=${encodeURIComponent(row.id)}`} aria-current={threadId === row.id ? 'page' : undefined}
                    className="block truncate rounded-lg px-3 py-3 hover:bg-neutral-800 aria-[current=page]:bg-neutral-800">{row.title}</a>
                )}
              </li>
            ))}
          </ul>
          {busy ? <p className="px-2 py-2 text-xs text-neutral-400">Loading…</p> : null}
          {!busy && !error && rows.length === 0 ? <p className="px-2 py-2 text-xs text-neutral-400">No saved chats yet.</p> : null}
          {nextPage !== null && !busy ? <button type="button" onClick={() => void load(nextPage)} className="min-h-11 px-2 text-indigo-300">Older chats</button> : null}
        </section>
      ) : null}
    </div>
  );
}
