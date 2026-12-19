// app/hifz/components/BookmarksClient.tsx — bookmarks list page (Stage 5, §6).
//
// Reads the shared 'quran_bookmarks_v2' store (lib/bookmarks.ts): ayah
// bookmarks saved from the surah reader / ayah page, and Mushaf page
// bookmarks saved from the reader toolbar. Each item can carry a note
// (added here), be opened, or be removed. Removing here removes it
// everywhere — the store is one list, not a copy.
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  loadBookmarks,
  saveBookmarks,
  bookmarkKey,
  type BookmarkEntry,
} from '../lib/bookmarks';
import { getSurahById } from '../surahs';
import { useT, localeTag } from '../lib/i18n';
import { EmptyState } from './HifzShared';
import { currentEdition, mushafHref } from './MushafDeepLink';
import { normalizeMushafEditionId } from '../lib/mushaf-edition';

export default function BookmarksClient() {
  const t = useT();
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[] | null>(null);
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  // Stage 6 (§19): recent reading locations — last-opened surahs (most
  // recent first, max 5) and the last Mushaf page, both stored on device.
  const [recentSurahs, setRecentSurahs] = useState<{ id: number; at: number }[]>([]);
  const [mushafPage, setMushafPage] = useState<number | null>(null);
  const [mushafEdition, setMushafEdition] = useState<ReturnType<typeof currentEdition>>('madani-1405');

  useEffect(() => {
    setBookmarks(loadBookmarks());
    try {
      const r = localStorage.getItem('ili_hifz_recent_surahs_v1');
      if (r) {
        const parsed = JSON.parse(r) as { id?: number; at?: number }[];
        setRecentSurahs(
          parsed
            .map((x) => ({ id: Number(x?.id), at: Number(x?.at ?? 0) }))
            .filter((x) => x.id >= 1 && x.id <= 114),
        );
      }
      const mp = localStorage.getItem('ili_mushaf_reader_pos_v1');
      if (mp) {
        const parsed = JSON.parse(mp) as { page?: number; edition?: string };
        if (typeof parsed.page === 'number') { setMushafPage(parsed.page); setMushafEdition(normalizeMushafEditionId(parsed.edition) ?? currentEdition()); }
      }
    } catch {
      /* ignore */
    }
  }, []);

  const update = (next: BookmarkEntry[]) => {
    saveBookmarks(next);
    setBookmarks(next);
  };

  const remove = (b: BookmarkEntry) => {
    if (!bookmarks) return;
    update(bookmarks.filter((x) => bookmarkKey(x) !== bookmarkKey(b)));
  };

  const saveNote = (b: BookmarkEntry) => {
    if (!bookmarks) return;
    const note = noteDraft.trim();
    update(
      bookmarks.map((x) =>
        bookmarkKey(x) === bookmarkKey(b)
          ? { ...x, ...(note ? { note } : { note: undefined }) }
          : x,
      ),
    );
    setEditingNote(null);
    setNoteDraft('');
  };

  if (bookmarks === null) {
    return (
      <div className="rounded-2xl border border-hairline bg-card p-5 shadow-card" aria-busy="true" aria-label={t('bm.loading')}>
        <div className="skeleton-bar h-4 w-2/5 animate-pulse" />
        <div className="skeleton-bar mt-3 h-4 w-4/5 animate-pulse" />
        <div className="skeleton-bar mt-3 h-4 w-3/5 animate-pulse" />
      </div>
    );
  }

  const ayahMarks = bookmarks.filter((b) => b.kind === 'ayah');
  const pageMarks = bookmarks.filter((b) => b.kind === 'page');
  const hasRecent = recentSurahs.length > 0 || mushafPage !== null;

  if (bookmarks.length === 0 && !hasRecent) {
    return (
      <EmptyState
        icon="bookmark"
        tone="violet"
        title={t('bm.empty')}
        ctaLabel={t('bm.browseSurahs')}
        href="/hifz"
      />
    );
  }

  const renderNoteRow = (b: BookmarkEntry) => {
    const k = bookmarkKey(b);
    if (editingNote === k) {
      return (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex-1 text-xs font-semibold text-[#6B7280]">
            {t('bm.note')}
            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder={t('bm.notePlaceholder')}
              maxLength={200}
              className="mt-1 block w-full min-h-11 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1.5 text-sm font-normal"
            />
          </label>
          <button
            type="button"
            onClick={() => saveNote(b)}
            className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
          >
            {t('bm.saveNote')}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingNote(null);
              setNoteDraft('');
            }}
            className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold"
          >
            {t('common.cancel')}
          </button>
        </div>
      );
    }
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {b.note && <span className="text-xs italic text-[#6B7280]">“{b.note}”</span>}
        <button
          type="button"
          onClick={() => {
            setEditingNote(k);
            setNoteDraft(b.note ?? '');
          }}
          className="btn-t -ml-3 text-sm"
        >
          {b.note ? t('bm.editNote') : t('bm.addNote')}
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Stage 6 (§19): recent reading locations. */}
      {hasRecent && (
        <section aria-labelledby="recent-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <h2 id="recent-heading" className="text-xl font-bold text-[#111827]">{t('bm.recentlyRead')}</h2>
          <p className="mt-1 text-sm text-[#6B7280]">
            {t('bm.recentNote')}
          </p>
          <ul className="mt-2 divide-y divide-hairline">
            {recentSurahs.map((r) => {
              const s = getSurahById(r.id);
              if (!s) return null;
              return (
                <li key={r.id} className="flex min-h-[56px] flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="font-semibold text-[#111827]">{s.name}</span>
                  {r.at > 0 && (
                    <span className="text-xs text-[#6B7280]">
                      {new Date(r.at).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                  <Link href={`/hifz/${s.slug}`} className="btn-t ml-auto -mr-3">
                    {t('bm.continue')}
                  </Link>
                </li>
              );
            })}
            {mushafPage !== null && (
              <li className="flex min-h-[56px] flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-semibold text-[#111827]">{t('bm.mushafPage').replace('{n}', String(mushafPage))}</span>
                <Link href={mushafHref({ page: mushafPage, fromEdition: mushafEdition })} className="btn-t ml-auto -mr-3">
                  {t('bm.openLink')}
                </Link>
              </li>
            )}
          </ul>
        </section>
      )}

      {bookmarks.length === 0 && (
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm leading-relaxed text-[#6B7280]">
            {t('bm.empty')}
          </p>
        </div>
      )}

      {ayahMarks.length > 0 && (
        <section aria-labelledby="ayah-bookmarks-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <h2 id="ayah-bookmarks-heading" className="text-xl font-bold text-[#111827]">
            {t('bm.savedAyahs').replace('{n}', String(ayahMarks.length))}
          </h2>
          <ul className="mt-2 divide-y divide-hairline">
            {[...ayahMarks]
              .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
              .map((b) => {
                const s = getSurahById(b.surahNumber ?? 0);
                const when = b.addedAt
                  ? new Date(b.addedAt).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric', year: 'numeric' })
                  : '';
                return (
                  <li key={bookmarkKey(b)} className="py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#111827]">
                        {s ? s.name : b.surahName ?? t('bm.surahFallback').replace('{n}', String(b.surahNumber))} {b.surahNumber}:{b.verseNumber}
                      </span>
                      {when && <span className="text-xs text-[#6B7280]">{when}</span>}
                      <span className="ml-auto flex gap-2">
                        {s && (
                          <Link
                            href={`/hifz/${s.slug}/${b.surahNumber}-${b.verseNumber}`}
                            className="btn-t"
                          >
                            {t('bm.open')}
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => remove(b)}
                          className="btn-danger"
                        >
                          {t('bm.remove')}
                        </button>
                      </span>
                    </div>
                    {renderNoteRow(b)}
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      {pageMarks.length > 0 && (
        <section aria-labelledby="page-bookmarks-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <h2 id="page-bookmarks-heading" className="text-xl font-bold text-[#111827]">
            {t('bm.savedPages').replace('{n}', String(pageMarks.length))}
          </h2>
          <ul className="mt-2 divide-y divide-hairline">
            {[...pageMarks]
              .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
              .map((b) => {
                const when = b.addedAt
                  ? new Date(b.addedAt).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric', year: 'numeric' })
                  : '';
                return (
                  <li key={bookmarkKey(b)} className="py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#111827]">{t('bm.mushafPage').replace('{n}', String(b.page))}</span>
                      {when && <span className="text-xs text-[#6B7280]">{when}</span>}
                      <span className="ml-auto flex gap-2">
                        <Link
                          href={mushafHref({ page: b.page ?? 1, fromEdition: normalizeMushafEditionId(b.edition) ?? 'madani-1405' })}
                          className="btn-t"
                        >
                          {t('bm.open')}
                        </Link>
                        <button
                          type="button"
                          onClick={() => remove(b)}
                          className="btn-danger"
                        >
                          {t('bm.remove')}
                        </button>
                      </span>
                    </div>
                    {renderNoteRow(b)}
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      <p className="text-xs leading-relaxed text-[#6B7280]">
        {t('bm.footer')}
      </p>
    </div>
  );
}
