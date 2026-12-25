'use client';

/**
 * PracticeClient — v1.11 practice tools (one route, ?tool=…):
 * talqin listen-and-repeat, weak-word drills, mistake map,
 * mutashabihat trainer, revision reminders (in-app), Ramadan mode,
 * word meanings on tap, family mode (share-code), milestone cards,
 * offline audio packs, voice search (Tilawa free recitation) and
 * friend leagues (share-code). Everything guest-first and on-device;
 * share codes carry only the numbers the user chooses to send —
 * never audio, never an account.
 *
 * v1.12 smoothness: this file is only the shell. Each tool lives in
 * ./practice/<Tool>.tsx and loads via next/dynamic, so opening one
 * tool parses that tool (+ shared.tsx) instead of all twelve. The
 * Tilawa engine stays behind VoiceTool's tap-time dynamic import and
 * RecitationCoach behind TalqinTool's dynamic import, as before.
 */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { FloatingBackButton, useScrolledPast } from './HifzShared';
import { useT } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadSettings } from '../progress';
import { readReaderSavedPos } from '../lib/reader-position';

const DailyTool = dynamic(() => import('./practice/DailyTool'), { ssr: false });
const TalqinTool = dynamic(() => import('./practice/TalqinTool'), { ssr: false });
const WeakTool = dynamic(() => import('./practice/WeakTool'), { ssr: false });
const MapTool = dynamic(() => import('./practice/MapTool'), { ssr: false });
const MutashabihatTool = dynamic(() => import('./practice/MutashabihatTool'), { ssr: false });
const RemindersTool = dynamic(() => import('./practice/RemindersTool'), { ssr: false });
const RamadanTool = dynamic(() => import('./practice/RamadanTool'), { ssr: false });
const MeaningsTool = dynamic(() => import('./practice/MeaningsTool'), { ssr: false });
const SnapshotList = dynamic(() => import('./practice/SnapshotList'), { ssr: false });
const MilestonesTool = dynamic(() => import('./practice/MilestonesTool'), { ssr: false });
const AudioTool = dynamic(() => import('./practice/AudioTool'), { ssr: false });
const VoiceTool = dynamic(() => import('./practice/VoiceTool'), { ssr: false });
/* Features-directory deep links: Studio subtools + Tafsir modes open
 * directly (lazy chunks; the directory itself loads neither). */
const StudioSheet = dynamic(() => import('./RecitationStudio').then((m) => m.StudioSheet), { ssr: false });
const TafsirCompare = dynamic(() => import('./TafsirCompare'), { ssr: false });

const STUDIO_TABS = ['lessons', 'review', 'revision', 'similar', 'settings', 'hint', 'planner', 'recall'] as const;

function StudioTool({ tab, mode }: { tab: string; mode: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [currentKey] = useState(() => readReaderSavedPos(847)?.ayah ?? '1:1');
  useEffect(() => {
    if (mode === 'pronunciation' || mode === 'follow' || mode === 'memory') {
      void import('./RecitationStudio').then((m) => m.saveStudioPrefs({ mode }));
    }
  }, [mode]);
  if (!open) return null;
  const initialTab = (STUDIO_TABS as readonly string[]).includes(tab)
    ? (tab as (typeof STUDIO_TABS)[number]) : 'settings';
  return (
    <StudioSheet
      currentKey={currentKey}
      initialTab={initialTab}
      onClose={() => { setOpen(false); router.push('/features'); }}
    />
  );
}

function TafsirTool({ mode }: { mode: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [verseKey, setVerseKey] = useState(() => readReaderSavedPos(847)?.ayah ?? '1:1');
  const [tafsirId] = useState(() => {
    try {
      const stored = Number(localStorage.getItem('ili_hifz_tafsir_v1') ?? '');
      if (stored > 0) return stored;
    } catch { /* fall through */ }
    return loadSettings().tafsirId ?? 169;
  });
  if (!open) return null;
  return (
    <TafsirCompare
      key={verseKey}
      verseKey={verseKey}
      initialTafsirId={tafsirId}
      initialMode={mode === 'compare' || mode === 'saved' ? mode : 'read'}
      onVerseChange={setVerseKey}
      onClose={() => { setOpen(false); router.push('/features'); }}
    />
  );
}

const TOOLS = [
  ['daily', 'practice.tool.daily'],
  ['talqin', 'practice.tool.talqin'],
  ['weak', 'practice.tool.weak'],
  ['map', 'practice.tool.map'],
  ['mutashabihat', 'practice.tool.mutashabihat'],
  ['reminders', 'practice.tool.reminders'],
  ['ramadan', 'practice.tool.ramadan'],
  ['meanings', 'practice.tool.meanings'],
  ['family', 'practice.tool.family'],
  ['milestones', 'practice.tool.milestones'],
  ['audio', 'practice.tool.audio'],
  ['voice', 'practice.tool.voice'],
  ['leagues', 'practice.tool.leagues'],
  ['studio', 'studio.coach'],
  ['tafsir', 'common.tafsir'],
] as const;
type Tool = (typeof TOOLS)[number][0];

const INK = 'var(--t-ink)'; // v1.16 P3: theme var, was hardcoded #1C2420 (unreadable in dark)
const MUTED = 'var(--t-muted)'; // v1.16 P3: theme var, was hardcoded #5B6B62

export default function PracticeClient() {
  const t = useT();
  const params = useSearchParams();
  const raw = params.get('tool') ?? 'talqin';
  const tool: Tool = (TOOLS.some(([k]) => k === raw) ? raw : 'talqin') as Tool;
  const title = t(TOOLS.find(([k]) => k === tool)?.[1] ?? 'practice.title');
  // v1.14 floating back: scrolled down, only the back button
  // remains (same destination as the header link; the header copy
  // drops its label/tab stop while the floating copy shows).
  const scrolled = useScrolledPast();
  return (
    /* v1.12 safe-area fix (Mehran's phone, 2026-12-14): this shell
       was plain px-4/pt-4, so with EdgeToEdge + viewport-fit=cover
       the back button sat under the status bar, overlapping it.
       safe-pt-4/safe-px-4 add the real insets on top of the same
       1rem design spacing (0 on desktop, so the website is
       unchanged). Bottom padding keeps its 7rem design spacing and
       adds the AdMob banner reserve on top (v1.12) instead of
       relying on a fixed allowance that a taller banner + gesture
       inset could eat into; reserve is 0 on the website. */
    <div
      className="safe-pt-4 safe-px-4 mx-auto w-full max-w-2xl px-4"
      style={{ paddingBottom: 'calc(7rem + var(--ili-ad-banner-h, 0px))' }}
    >
      {scrolled && (
        <FloatingBackButton label={t('practice.backFeatures')} href="/?dashboard=1" prefetch={false} />
      )}
      <header className="flex items-center gap-3">
        <Link href="/?dashboard=1" prefetch={false}
          aria-label={scrolled ? undefined : t('practice.backFeatures')}
          aria-hidden={scrolled || undefined}
          tabIndex={scrolled ? -1 : undefined}
          data-testid="header-back"
          className="press flex min-h-11 min-w-11 items-center justify-center rounded-full border border-hairline bg-card text-lg font-bold"
          style={{ color: INK }}>
          ←
        </Link>
        <div>
          <h1 className="text-xl font-extrabold leading-tight" style={{ color: INK }}>{title}</h1>
          <p className="text-xs" style={{ color: MUTED }}>{t('practice.subtitle')}</p>
        </div>
      </header>
      <nav aria-label={t('practice.toolsAria')} className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {TOOLS.map(([key, label]) => (
          /* prefetch={false}: twelve same-route query links entering
             the viewport otherwise each prefetch the route in the
             background on open (v1.12 smoothness); the tool chunk
             itself is local and loads on tap. */
          <Link key={key} href={`/hifz/practice?tool=${key}`} prefetch={false} aria-current={tool === key ? 'page' : undefined}
            className={`press flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-semibold ${tool === key ? 'bg-emerald-700 text-white' : 'border border-hairline bg-card'}`}
            style={tool === key ? undefined : { color: INK }}>
            {t(label)}
          </Link>
        ))}
      </nav>
      <main className="mt-4">
        {tool === 'daily' && <DailyTool />}
        {tool === 'talqin' && <TalqinTool />}
        {tool === 'weak' && <WeakTool />}
        {tool === 'map' && <MapTool />}
        {tool === 'mutashabihat' && <MutashabihatTool />}
        {tool === 'reminders' && <RemindersTool />}
        {tool === 'ramadan' && <RamadanTool />}
        {tool === 'meanings' && <MeaningsTool />}
        {tool === 'family' && (
          <SnapshotList
            title={t('practice.familyTitle')}
            intro={t('practice.familyIntro')}
            kind="family"
            storageKey="ili_family_roster_v1"
          />
        )}
        {tool === 'milestones' && <MilestonesTool />}
        {tool === 'audio' && <AudioTool />}
        {tool === 'voice' && <VoiceTool />}
        {tool === 'studio' && <StudioTool tab={params.get('tab') ?? 'settings'} mode={params.get('mode')} />}
        {tool === 'tafsir' && <TafsirTool mode={params.get('mode')} />}
        {tool === 'leagues' && (
          <SnapshotList
            title={t('practice.leagueTitle')}
            intro={t('practice.leagueIntro')}
            kind="league"
            storageKey="ili_league_members_v1"
            needsLeague
          />
        )}
      </main>
    </div>
  );
}
