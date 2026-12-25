// app/hifz/components/ReaderSettings.tsx — Step 5 of the step-by-step
// Tarteel match: the "Settings" full-screen page. Opens from the gear
// icon in the reader's top bar. Layout follows the two reference
// screenshots (top + scrolled): very light grey background, circular
// back button + "Settings" title, a horizontally scrollable banner
// (pink Testing Mode card), then grouped white cards — Experiences,
// Quran Appearance, Appearance, Notifications, Sounds & Haptics,
// Downloads, Privacy, App (Install app, hidden once installed) —
// each row with a small black icon, a label, and
// a light grey chevron. The page scrolls vertically; the header stays
// fixed. No "Tarteel" / "Premium" wording anywhere.
//
// Navigation is a proper STACK (Settings subtree, 2026-11-25): every
// row opens its own real sub-screen (see SettingsScreens.tsx), and
// every sub-screen has a back button that returns to the previous
// screen — Settings → sub-screen → back → Settings. Nested jumps
// push another screen on top, and back unwinds one step at a time.
// The Mushaf Layout row opens the full Mushaf Layout screen (commit
// E); TEST YOURSELF navigates to the dedicated test page
// (/hifz/test); Data Usage and Delete All Audio Data are full
// screens too (commit E).
//
// The reader's book button opens Settings seeded at the Mushaf Layout
// screen (initialScreen): back from that seeded screen returns to
// the reader, not to Settings main.
//
// Alive pass (2026-11-25): every remaining row works. Hidden Verses
// is a real switch on the reader's state; Language is a real picker
// over the 13 locales (v1.6 FIX 4); Reciters is a real picker over the 12
// recitations (the reader's Listen uses the picked one); Testing
// Mode opens the reader in Testing Mode; Data Usage shows the real
// on-device storage numbers. Leaderboard follow-up: the Privacy row
// "Show me on the global leaderboard" is a real opt-in switch writing
// `profiles.show_on_leaderboard` (migration 0002, applied live);
// guests see it disabled — an account is needed.

'use client';

import { afterPaint } from '../lib/after-paint';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_RECITER_ID, DEFAULT_TRANSLATION_ID, loadSettings, saveSettings } from '../progress';
import { TAFSIR_ID } from '../../quran/lib';
import type { ReaderLayoutMode } from '../lib/layout-mode';
import type { PageFlow } from '../lib/page-flow';
import type { MushafVerse } from '../lib/fetch';
import type { QuranScript } from '../lib/script';
import type { MushafEditionId, MushafLinesPerPage } from '../lib/mushaf-edition';
import {
  AiPersonalisationScreen,
  CreditsScreen,
  DataUsageScreen,
  DeleteAudioScreen,
  DroppedConnectionScreen,
  HiddenVersesScreen,
  LanguageScreen,
  ListeningScreen,
  MarkingScreen,
  MistakeFeedbackScreen,
  MushafLayoutScreen,
  RecitationScreen,
  RecitersScreen,
  RemindersScreen,
  SessionStartStopScreen,
  TafsirScreen,
  TestingModeScreen,
  ThemeScreen,
  TranslationsScreen,
} from './SettingsScreens';
/* v1.7 (item 38/G10): shared modal focus (trap + initial focus +
   restoration) for the settings shell and its nested sub-screens. */
import { useModalFocus } from './SharedSheets';
import { FLOATING_BACK_THRESHOLD_PX, FloatingBackButton, PromoCard, useModalBackHandler } from './HifzShared';
import MushafTypeScreen from './MushafTypeScreen';
import { useT } from '../lib/i18n';
import { useExactScrollRestore } from '../lib/use-exact-scroll-restore';
import { filterSettingsSections, foldSearchText } from '../lib/settings-search';
import SettingsSearchBox from './SettingsSearchBox';
import { useLeaderboardPrivacy } from './useLeaderboardPrivacy';
import {
  LEARNING_PROFILE_KEY, effectiveScheduler, resolveLearningPrefs,
} from '../lib/fsrs';

/** Current scheduler label key for the AI entry subtitle (v1.35:
 *  the entry shows ONLY the scheduler in use, not both options). */
function currentSchedulerLabelKey(): string {
  try {
    const prefs = resolveLearningPrefs(
      JSON.parse(localStorage.getItem(LEARNING_PROFILE_KEY) ?? 'null'));
    return effectiveScheduler(prefs) === 'fsrs'
      ? 'learn.schedulerFsrs' : 'learn.schedulerLegacy';
  } catch {
    return 'learn.schedulerFsrs';
  }
}

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

/* ---------------------------------------------------------------- */
/*  Icons (inline SVG, our own).                                     */
/* ---------------------------------------------------------------- */

function IconChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" style={{ stroke: INK }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}
function IconChevronRight() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}
function IconMic() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2.5" width="6" height="12" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3.5" />
    </svg>
  );
}
function IconHeadphones() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 14.5v-2.5a7.5 7.5 0 0 1 15 0v2.5" />
      <rect x="3" y="13.5" width="4" height="7" rx="1.8" />
      <rect x="17" y="13.5" width="4" height="7" rx="1.8" />
    </svg>
  );
}
function IconBookOpen() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 6.5C10.5 5 8 4.5 5 5c-1 .2-2 .6-2 1.4v11.2c0 .8 1 1.2 2 1 3-.5 5.5 0 7 1.5 1.5-1.5 4-2 7-1.5 1 .2 2-.2 2-1V6.4c0-.8-1-1.2-2-1.4-3-.5-5.5 0-7 1.5Z" />
      <path d="M12 6.5v12.6" />
    </svg>
  );
}
function IconEyeOff() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 12C5 7.5 8.5 5.5 12 5.5c3.5 0 7 2 9.5 6.5-2.5 4.5-6 6.5-9.5 6.5-3.5 0-7-2-9.5-6.5Z" />
      <circle cx="12" cy="12" r="2.6" style={{ fill: INK }} stroke="none" />
      <path d="M4.5 4.5l15 15" />
    </svg>
  );
}
function IconMarker() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Z" />
      <path d="M13.5 7.5l3 3" />
    </svg>
  );
}
function IconGlobe() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z" />
    </svg>
  );
}
function IconSun() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19" />
    </svg>
  );
}
function IconBell() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7.5-2.5 7.5h17S18 15 18 9" />
      <path d="M10.3 20.5a2 2 0 0 0 3.4 0" />
    </svg>
  );
}
function IconDownload() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v11" />
      <path d="M7 10l5 5 5-5" />
      <path d="M4 20h16" />
    </svg>
  );
}
function IconSpeaker() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9.5v5h3.5L12 19.5v-15L7.5 9.5H4Z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6" />
      <path d="M18 6.5a8 8 0 0 1 0 11" />
    </svg>
  );
}
function IconPlayCircle() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.5l5.5 3.5L10 15.5v-7Z" style={{ fill: INK }} stroke="none" />
    </svg>
  );
}
function IconWifiOff() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 9a15 15 0 0 1 5-3.3M12 5.5c2.9 0 5.7 1 8 2.8M5.5 12.5a10 10 0 0 1 3.5-2.3M12 12.5c1.9 0 3.7.7 5 1.8" />
      <circle cx="12" cy="18.5" r="1.4" style={{ fill: INK }} stroke="none" />
      <path d="M4 4l16 16" />
    </svg>
  );
}
function IconCheckCircle() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.8 2.8L16.5 9" />
    </svg>
  );
}
function IconLock() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="10.5" width="16" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
function IconMinusCircle() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <circle cx="12" cy="12" r="10" style={{ fill: INK }} />
      <path d="M8 12h8" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
function IconTrophy() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" style={{ stroke: INK }} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 5.5H4.5a2.75 2.75 0 0 0 2.75 4.5M17 5.5h2.5a2.75 2.75 0 0 1-2.75 4.5" />
      <path d="M12 14v3.5" />
      <path d="M8.5 20.5h7" />
    </svg>
  );
}

// Gold 4-point sparkle, as in the pink banner's decoration.

/* ---------------------------------------------------------------- */
/*  Sections — the reference's sections; each row has a real        */
/*  destination.                                                     */
/* ---------------------------------------------------------------- */

export type SettingsScreenId =
  | 'recitation'
  | 'listening'
  | 'reciters'
  | 'hiddenVerses'
  | 'marking'
  | 'language'
  | 'theme'
  | 'reminders'
  | 'mistakeFeedback'
  | 'sessionStartStop'
  | 'droppedConnection'
  | 'testingMode'
  | 'translations'
  | 'tafsir'
  | 'mushafLayout'
  | 'mushafType'
  | 'dataUsage'
  | 'deleteAudio'
  | 'credits'
  | 'aiPersonalisation';

/* (Screen titles live in each SubScreen / MushafTypeScreen — the
   shell header only ever says "Settings" now.) */

type RowAction = { kind: 'screen'; screen: SettingsScreenId } | { kind: 'leaderboard' } | { kind: 'link'; href: string };

type RowDef = { icon: () => React.JSX.Element; key: string; subKeys?: string[]; dynamicSub?: 'scheduler'; action: RowAction };
type SectionDef = { titleKey: string; rows: RowDef[] };

const SECTIONS: SectionDef[] = [
  {
    titleKey: 'set.secExperiences',
    rows: [
      { icon: IconMic, key: 'set.recitation', action: { kind: 'screen', screen: 'recitation' } },
      { icon: IconHeadphones, key: 'set.listening', action: { kind: 'screen', screen: 'listening' } },
    ],
  },
  {
    titleKey: 'set.secQuranAppearance',
    rows: [
      { icon: IconBookOpen, key: 'set.mushafLayoutRow', action: { kind: 'screen', screen: 'mushafLayout' } },
      { icon: IconEyeOff, key: 'set.hiddenVersesRow', action: { kind: 'screen', screen: 'hiddenVerses' } },
      { icon: IconMarker, key: 'set.markingRow', action: { kind: 'screen', screen: 'marking' } },
    ],
  },
  {
    titleKey: 'set.secAppearance',
    rows: [
      { icon: IconGlobe, key: 'set.language', action: { kind: 'screen', screen: 'language' } },
      { icon: IconSun, key: 'set.theme', action: { kind: 'screen', screen: 'theme' } },
    ],
  },
  {
    titleKey: 'learn.title',
    rows: [
      { icon: IconCheckCircle, key: 'learn.personalisation', subKeys: ['learn.schedulerFsrs', 'learn.schedulerLegacy'], dynamicSub: 'scheduler', action: { kind: 'screen', screen: 'aiPersonalisation' } },
    ],
  },
  {
    titleKey: 'set.secNotifications',
    rows: [{ icon: IconBell, key: 'set.reminders', action: { kind: 'screen', screen: 'reminders' } }],
  },
  {
    titleKey: 'set.secSounds',
    rows: [
      { icon: IconSpeaker, key: 'set.mistakeFeedback', action: { kind: 'screen', screen: 'mistakeFeedback' } },
      { icon: IconPlayCircle, key: 'set.sessionStartStop', action: { kind: 'screen', screen: 'sessionStartStop' } },
      { icon: IconWifiOff, key: 'set.droppedConnection', action: { kind: 'screen', screen: 'droppedConnection' } },
      { icon: IconCheckCircle, key: 'set.testingModeRow', action: { kind: 'screen', screen: 'testingMode' } },
    ],
  },
  {
    titleKey: 'set.secDownloads',
    rows: [
      { icon: IconDownload, key: 'set.recitersRow', action: { kind: 'screen', screen: 'reciters' } },
      { icon: IconBookOpen, key: 'set.translationsRow', action: { kind: 'screen', screen: 'translations' } },
      { icon: IconBookOpen, key: 'set.tafsirRow', action: { kind: 'screen', screen: 'tafsir' } },
    ],
  },
  {
    titleKey: 'set.secPrivacy',
    rows: [
      { icon: IconTrophy, key: 'set.leaderboard', action: { kind: 'leaderboard' } },
      { icon: IconLock, key: 'set.dataUsage', action: { kind: 'screen', screen: 'dataUsage' } },
      { icon: IconLock, key: 'set.yourData', subKeys: ['studio.vault', 'studio.vaultPassword'], action: { kind: 'link', href: '/hifz/settings/data#vault' } },
      { icon: IconLock, key: 'consent.privacyPolicy', action: { kind: 'link', href: '/privacy' } },
      { icon: IconMinusCircle, key: 'set.deleteAudioRow', action: { kind: 'screen', screen: 'deleteAudio' } },
    ],
  },
];

/* App section — Credits (licence attribution, v1.22) is always
 *  reachable here. (v1.24: the website-only "Install app" row and
 *  its browser install instructions are removed from the app.) */
const APP_SECTION: SectionDef = {
  titleKey: 'set.secApp',
  rows: [
    { icon: IconMic, key: 'set.micHelp', action: { kind: 'link', href: '/hifz/settings/microphone' } },
    { icon: IconBookOpen, key: 'rb.set.account', action: { kind: 'link', href: '/hifz/settings/account' } },
    { icon: IconBookOpen, key: 'set.creditsRow', action: { kind: 'screen', screen: 'credits' } },
  ],
};

/* ---------------------------------------------------------------- */
/*  Banner decoration — our own drawing: three tilted gradient       */
/*  capsules, a green circle peeking at the right edge, gold         */
/*  sparkles and white rays, as in the reference pink card.          */
/* ---------------------------------------------------------------- */


/* ---------------------------------------------------------------- */
/*  Overlay                                                            */
/* ---------------------------------------------------------------- */

export default function ReaderSettings({
  open,
  onClose,
  onTestYourself,
  initialScreen,
  hideVerses,
  onToggleHideVerses,
  detectMistakes,
  onToggleDetectMistakes,
  hideMarkers,
  onToggleHideMarkers,
  mistakeMarkingOn,
  onToggleMistakeMarking,
  similarOn,
  onToggleSimilar,
  tajweedOn,
  onToggleTajweed,
  playSpeed,
  onPlaySpeedChange,
  translationId,
  onSelectTranslation,
  tafsirId,
  onSelectTafsir,
  layoutMode,
  onSelectLayout,
  pageFlow,
  onSelectPageFlow,
  edition,
  onSelectEdition,
  linesPerPage,
  onSelectLines,
  page,
  pageVerses,
  script,
  saveAudio,
  onToggleSaveAudio,
  onStackChange,
  restoreStack,
}: {
  open: boolean;
  onClose: () => void;
  /** TEST YOURSELF navigates to the dedicated test page (/hifz/test). */
  onTestYourself?: () => void;
  /** The reader's book button opens Settings seeded at the Mushaf
   *  Layout screen: back from that seeded screen returns to the
   *  reader, not to Settings main. Absent = start at main. */
  initialScreen?: SettingsScreenId | null;
  /** Alive pass: the Hidden Verses row toggles the reader's state. */
  hideVerses?: boolean;
  onToggleHideVerses?: () => void;
  /** Settings subtree: Recitation screen — mistake detection. */
  detectMistakes?: boolean;
  onToggleDetectMistakes?: (v: boolean) => void;
  /** Settings subtree: Hidden Verses screen — ayah-end markers. */
  hideMarkers?: boolean;
  onToggleHideMarkers?: (v: boolean) => void;
  /** Settings subtree: Marking screen — mistake-history washes. */
  mistakeMarkingOn?: boolean;
  onToggleMistakeMarking?: (v: boolean) => void;
  /** Settings subtree: Marking screen — similar-phrase colouring. */
  similarOn?: boolean;
  onToggleSimilar?: (v: boolean) => void;
  /** Fourth refinement: Marking screen — tajweed colours. */
  tajweedOn?: boolean;
  onToggleTajweed?: (v: boolean) => void;
  /** Settings subtree: Listening screen — Listen play speed. */
  playSpeed?: number;
  onPlaySpeedChange?: (v: number) => void;
  /** Settings subtree: Translations screen — the reader's translation. */
  translationId?: number;
  onSelectTranslation?: (id: number) => void;
  /** Settings subtree: Tafsir screen — the reader's tafsir. */
  tafsirId?: number;
  onSelectTafsir?: (id: number) => void;
  /** Settings subtree (commit E): Mushaf Layout screen — the
   *  reader's display layout. */
  layoutMode?: ReaderLayoutMode;
  onSelectLayout?: (m: ReaderLayoutMode) => void;
  pageFlow?: PageFlow;
  onSelectPageFlow?: (f: PageFlow) => void;
  /** Fourth refinement: Mushaf Type screen — the reader's edition. */
  edition?: MushafEditionId;
  onSelectEdition?: (id: MushafEditionId) => void;
  /** Lines per page (Settings only, v1.14) — Mushaf Layout screen. */
  linesPerPage?: MushafLinesPerPage;
  onSelectLines?: (lines: MushafLinesPerPage) => void;
  /** The mushaf page the reader is on — the Layout screen previews
   *  this page. */
  page?: number;
  pageVerses?: MushafVerse[] | null;
  script?: QuranScript;
  /** Settings subtree (commit E): Data Usage screen — whether the
   *  coach saves session recordings on this device. */
  saveAudio?: boolean;
  onToggleSaveAudio?: (v: boolean) => void;
  /** Overlay-history sync (2026-12-25): report the sub-screen stack
   *  so the reader can encode it in the URL (Back pops one screen,
   *  Forward restores it); `restoreStack` re-applies a stack from
   *  Back/Forward/direct load. Token-keyed so a restore never
   *  fights the user's own push/pop. */
  onStackChange?: (stack: SettingsScreenId[]) => void;
  restoreStack?: { stack: SettingsScreenId[]; token: number; seeded?: SettingsScreenId | null } | null;
}) {
  const t = useT();
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  const allSections = [...SECTIONS, APP_SECTION];
  /** Settings search (v1.28 adoption 3): filters the section/row
   *  data model, diacritic/harakat-insensitive. Back clears the
   *  query before closing (see the modal back handler below). */
  const [searchQuery, setSearchQuery] = useState('');
  const searching = foldSearchText(searchQuery).length > 0;
  const visibleSections = filterSettingsSections(
    allSections.map((section) => ({ title: t(section.titleKey), rows: section.rows, titleKey: section.titleKey })),
    searchQuery,
    (row: RowDef) => [t(row.key), ...(row.subKeys ?? []).map((k) => t(k))].join(' '),
  );
  /** Navigation stack: [] is the Settings main screen; each push
   *  adds a sub-screen; back pops one. Reset on every open so a
   *  reopened Settings always starts at the main screen — unless
   *  `initialScreen` seeds it (the book button). */
  const [stack, setStack] = useState<SettingsScreenId[]>([]);
  const [seededScreen, setSeededScreen] = useState<SettingsScreenId | null>(null);
  useEffect(() => {
    if (open) {
      setStack(initialScreen ? [initialScreen] : []);
      setSeededScreen(initialScreen ?? null);
      setSearchQuery('');
    }
  }, [open, initialScreen]);
  const restoreTokenRef = useRef(0);
  useEffect(() => {
    if (!restoreStack || restoreStack.token === restoreTokenRef.current) return;
    restoreTokenRef.current = restoreStack.token;
    setStack(restoreStack.stack);
    setSeededScreen(restoreStack.seeded ?? null);
  }, [restoreStack]);
  useEffect(() => {
    onStackChange?.(stack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack]);
  const current: SettingsScreenId | null = stack.length > 0 ? stack[stack.length - 1] : null;
  const push = (screen: SettingsScreenId) => setStack((s) => [...s, screen]);
  const pop = () => setStack((s) => (s.length === 0 ? s : s.slice(0, -1)));
  /** Back from the current screen: pop one step — except when the
   *  stack holds only the seeded screen (opened from the book
   *  button), where back returns to the reader. Every sub-screen's
   *  back button and the shell header use this one helper, so no
   *  screen can strand the user. */
  const backFromCurrent = () => {
    if (current !== null && stack.length === 1 && current === seededScreen) onClose();
    else pop();
  };
  // v1.8 (item 6): system Back pops ONE sub-screen, mirroring the
  // on-screen back; at the main screen it returns false and the
  // reader closes the whole Settings overlay.
  useModalBackHandler(open && (current !== null || searching), () => {
    if (current === null && searching) {
      setSearchQuery('');
      return true;
    }
    backFromCurrent();
    return true;
  });
  /** Reciters: the picked recitation for Listen (settings doc
   *  `reciterId`, default 7 Alafasy). The reader's playback reads it
   *  when a take starts. Owned here so the Listening and Reciters
   *  screens share one value. */
  const [reciterId, setReciterId] = useState<number>(() => {
    try {
      return loadSettings().reciterId ?? DEFAULT_RECITER_ID;
    } catch {
      return DEFAULT_RECITER_ID;
    }
  });
  const chooseReciter = (id: number) => {
    setReciterId(id);
    try {
      const settings = loadSettings();
      saveSettings({ ...settings, reciterId: id });
    } catch {
      /* storage unavailable — the choice still applies this session */
    }
  };
  /** Leaderboard opt-in (migration 0002, applied live 2026-11-25),
   *  verified (v1.28 adoption 4): no optimistic flip — the switch
   *  changes only when the returned profile row confirms the new
   *  value; uid re-checked; missing profile / failure is an error
   *  with retry. Guests see the row disabled — an account is
   *  needed. Turning it off removes the member from the board. */
  const {
    state: lbState,
    optedIn: lbOptedIn,
    saving: lbSaving,
    error: lbError,
    toggle: handleLeaderboardToggle,
    retry: retryLeaderboard,
  } = useLeaderboardPrivacy(open);

  // Mount / fade lifecycle: mount, then fade in; on close, fade out
  // and unmount after the transition.
  useEffect(() => {
    if (open) {
      setRendered(true);
      return afterPaint(() => setShown(true));
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 200);
    return () => window.clearTimeout(timer);
  }, [open ]);

  /* v1.7 (item 38/G10): focus trap + initial focus + restoration for
     the whole settings shell, including its nested sub-screens
     (Theme, Language, Mushaf Layout, …) — they all render inside
     this one role="dialog" shell, so one trap covers the stack. */
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(panelRef, open);
  // Exact main-list position (v1.13): sub-screen → back lands on the
  // same row, not up or down. The hook retries while layout settles
  // and never saves a clamped restore over the real position.
  const {
    ref: mainScrollerRef,
    onScroll: saveMainScroll,
    save: saveMainScrollNow,
  } = useExactScrollRestore(
    'ili_settings_main_scroll_v1',
    rendered && current === null,
  );
  // v1.14 floating back on the main Settings list, same pattern as
  // SubScreen: scrolled → title fades, floating chip is the only
  // chrome, header height (and exact restore) unchanged.
  const [mainScrolled, setMainScrolled] = useState(false);
  useEffect(() => {
    if (!rendered || current !== null) return;
    const el = mainScrollerRef.current;
    if (el) setMainScrolled(el.scrollTop > FLOATING_BACK_THRESHOLD_PX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered, current]);

  if (!rendered) return null;

  const onRowAction = (action: RowAction) => {
    if (action.kind === 'screen') {
      saveMainScrollNow();
      push(action.screen);
    } else if (action.kind === 'link') {
      saveMainScrollNow();
      window.location.assign(action.href);
    }
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      data-testid="settings-unified"
      data-quick-layout={current === 'mushafLayout' && seededScreen === 'mushafLayout' ? 'yes' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget && current === 'mushafLayout' && seededScreen === 'mushafLayout') backFromCurrent();
      }}
      aria-label={t('dash.feat.settings')}
      className="absolute inset-0 z-[70] flex flex-col transition-opacity duration-200"
      style={{ backgroundColor: 'var(--reader-bg)', opacity: shown ? 1 : 0 }}
    >
      {/* Header: back button left, title right. Shown ONLY on the
          main screen — every sub-screen renders its own header via
          SubScreen, and two headers stacked was a real defect (the
          shell header used to render above every sub-screen). On the
          main screen back returns to the reader. */}
      {current === null && mainScrolled && (
        <FloatingBackButton label={t('rb.search.goBack')} onClick={onClose} />
      )}
      {current === null && (
        <header className="safe-pt-4 safe-px-4 flex shrink-0 items-center gap-3 px-4 pb-3">
          <button
            type="button"
            aria-label={mainScrolled ? undefined : t('rb.search.goBack')}
            aria-hidden={mainScrolled || undefined}
            tabIndex={mainScrolled ? -1 : undefined}
            data-testid="header-back"
            onClick={onClose}
            className="hit-48-28 flex h-7 w-7 items-center justify-center rounded-full border border-[#D1D5DB] bg-white"
          >
            <IconChevronLeft />
          </button>
          <h1
            className="text-[20px] font-semibold leading-none transition-opacity duration-200"
            style={{ color: INK, opacity: mainScrolled ? 0 : 1 }}
            aria-hidden={mainScrolled || undefined}
          >
            {t('dash.feat.settings')}
          </h1>
        </header>
      )}

      {current === 'recitation' ? (
        <RecitationScreen
          onBack={backFromCurrent}
          detectMistakes={detectMistakes ?? true}
          onToggleDetectMistakes={(v) => onToggleDetectMistakes?.(v)}
        />
      ) : current === 'listening' ? (
        <ListeningScreen
          onBack={backFromCurrent}
          reciterId={reciterId}
          onChooseReciter={chooseReciter}
          playSpeed={playSpeed ?? 1}
          onPlaySpeedChange={(v) => onPlaySpeedChange?.(v)}
          onOpenReciters={() => push('reciters')}
        />
      ) : current === 'reciters' ? (
        <RecitersScreen onBack={backFromCurrent} reciterId={reciterId} onChooseReciter={chooseReciter} />
      ) : current === 'hiddenVerses' ? (
        <HiddenVersesScreen
          onBack={backFromCurrent}
          hideVerses={hideVerses ?? false}
          onToggleHideVerses={() => onToggleHideVerses?.()}
          hideMarkers={hideMarkers ?? false}
          onToggleHideMarkers={(v) => onToggleHideMarkers?.(v)}
        />
      ) : current === 'marking' ? (
        <MarkingScreen
          onBack={backFromCurrent}
          tajweedOn={tajweedOn ?? true}
          onToggleTajweed={(v) => onToggleTajweed?.(v)}
          highlightMistakes={mistakeMarkingOn ?? true}
          onToggleHighlightMistakes={(v) => onToggleMistakeMarking?.(v)}
          colorSimilar={similarOn ?? false}
          onToggleColorSimilar={(v) => onToggleSimilar?.(v)}
        />
      ) : current === 'language' ? (
        <LanguageScreen onBack={backFromCurrent} />
      ) : current === 'theme' ? (
        <ThemeScreen onBack={backFromCurrent} />
      ) : current === 'reminders' ? (
        <RemindersScreen onBack={backFromCurrent} />
      ) : current === 'mistakeFeedback' ? (
        <MistakeFeedbackScreen onBack={backFromCurrent} onOpenRecitation={() => push('recitation')} />
      ) : current === 'sessionStartStop' ? (
        <SessionStartStopScreen onBack={backFromCurrent} />
      ) : current === 'droppedConnection' ? (
        <DroppedConnectionScreen onBack={backFromCurrent} />
      ) : current === 'testingMode' ? (
        <TestingModeScreen onBack={backFromCurrent} />
      ) : current === 'translations' ? (
        <TranslationsScreen
          onBack={backFromCurrent}
          translationId={translationId ?? DEFAULT_TRANSLATION_ID}
          onSelectTranslation={(id) => onSelectTranslation?.(id)}
        />
      ) : current === 'tafsir' ? (
        <TafsirScreen
          onBack={backFromCurrent}
          tafsirId={tafsirId ?? TAFSIR_ID}
          onSelectTafsir={(id) => onSelectTafsir?.(id)}
        />
      ) : current === 'mushafLayout' ? (
        <MushafLayoutScreen
          onBack={backFromCurrent}
          layoutMode={layoutMode ?? 'text'}
          onSelectLayout={(m) => onSelectLayout?.(m)}
          pageFlow={pageFlow ?? 'page'}
          onSelectPageFlow={(f) => onSelectPageFlow?.(f)}
          onOpenMushafType={() => push('mushafType')}
          page={page ?? 1}
          pageVerses={pageVerses ?? null}
          script={script ?? 'uthmani'}
          tajweedOn={tajweedOn ?? true}
          linesPerPage={linesPerPage ?? 15}
          translationId={translationId ?? DEFAULT_TRANSLATION_ID}
          onSelectLines={(n) => onSelectLines?.(n)}
        />
      ) : current === 'mushafType' ? (
        /* The fourth-refinement screen, now inside the stack: back
           returns to the Mushaf Layout screen it came from. */
        <MushafTypeScreen
          open
          onClose={backFromCurrent}
          edition={edition ?? 'madani-1405'}
          onSelect={(id) => onSelectEdition?.(id)}
          tajweedOn={tajweedOn ?? true}
          onToggleTajweed={(v) => onToggleTajweed?.(v)}
        />
      ) : current === 'dataUsage' ? (
        <DataUsageScreen
          onBack={backFromCurrent}
          saveAudio={saveAudio ?? true}
          onToggleSaveAudio={(v) => onToggleSaveAudio?.(v)}
        />
      ) : current === 'deleteAudio' ? (
        <DeleteAudioScreen onBack={backFromCurrent} />
      ) : current === 'credits' ? (
        <CreditsScreen onBack={backFromCurrent} />
      ) : current === 'aiPersonalisation' ? (
        <AiPersonalisationScreen onBack={backFromCurrent} />
      ) : (
        /* Scrollable main screen: banner + grouped sections. */
        <div
          ref={mainScrollerRef}
          onScroll={(e) => {
            saveMainScroll();
            const next = e.currentTarget.scrollTop > FLOATING_BACK_THRESHOLD_PX;
            setMainScrolled((prev) => (prev === next ? prev : next));
          }}
          data-testid="settings-main-scroller"
          className="safe-pb-8 min-h-0 flex-1 overflow-y-auto px-4"
        >
          {/* Top banner — the Testing Mode card only. The "Get
              Started" card is gone: there is no tutorial to view, so
              a button for one would be a dead control. */}
          <div className="mt-3">
            <SettingsSearchBox
              query={searchQuery}
              onQueryChange={setSearchQuery}
              testId="settings-overlay-search"
            />
          </div>
          {!searching && (
          <div className="mt-3">
            <PromoCard
              eyebrow={t('rb.dash.testingModeLabel')}
              title={t('rb.set.newFeatureTesting')}
              body={t('set.testBanner')}
              ctaLabel={t('rb.dash.testYourselfNow')}
              onClick={onTestYourself}
              testId="settings-test-yourself"
            />
          </div>
          )}
          {searching && visibleSections.length === 0 && (
            <p role="status" className="mt-6 px-1.5 text-[14px]" style={{ color: MUTED }}>
              {t('picker.noResults')}
            </p>
          )}

          {/* Grouped sections. */}
          {visibleSections.map((section, si) => (
            <section key={section.titleKey} className={si === 0 ? 'mt-3' : 'mt-5'}>
              <h2 className="mb-1.5 px-1.5 text-[16px] font-bold" style={{ color: INK }}>
                {t(section.titleKey)}
              </h2>
              <div className="overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
                {section.rows.map((row, ri) => {
                  const RowIcon = row.icon;
                  return (
                    <div key={row.key}>
                      {ri > 0 && <div className="ms-12 me-4 border-t border-[#EFEFEF]" />}
                      {row.action.kind === 'leaderboard' ? (
                        /* Leaderboard opt-in: a real switch for signed-in
                           users; disabled for guests (an account is
                           needed) and while the profile is loading. */
                        <div className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px]">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                            <RowIcon />
                          </span>
                          <span
                            className="min-w-0 flex-1 text-[15px]"
                            style={{ color: INK, opacity: lbState === 'ready' ? 1 : 0.55 }}
                          >
                            {t(row.key)}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={lbOptedIn}
                            aria-label={t('set.leaderboard')}
                            data-testid="settings-leaderboard-toggle"
                            disabled={lbState !== 'ready' || lbSaving}
                            onClick={() => void handleLeaderboardToggle()}
                            className="ili-switch relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60"
                            style={{ backgroundColor: lbOptedIn ? '#15803D' : '#72827a' }}
                          >
                            <span
                              className="absolute top-0.5 h-5 w-5 rounded-full toggle-knob shadow transition-all"
                              style={{ insetInlineStart: lbOptedIn ? '22px' : '2px' }}
                            />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRowAction(row.action)}
                          className="flex min-h-12 w-full items-center gap-3 px-4 py-[14px] text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D]"
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                            <RowIcon />
                          </span>
                          <span className="settings-overflow-wrap min-w-0 flex-1 text-[15px]" style={{ color: INK }}>
                            {t(row.key)}
                            {row.dynamicSub === 'scheduler' ? (
                              <span className="block text-[12px] leading-snug" style={{ color: MUTED }}>
                                {t(currentSchedulerLabelKey())}
                              </span>
                            ) : row.subKeys && row.subKeys.length > 0 && (
                              <span className="block text-[12px] leading-snug" style={{ color: MUTED }}>
                                {row.subKeys.map((k) => t(k)).join(' · ')}
                              </span>
                            )}
                          </span>
                          <IconChevronRight />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {section.titleKey === 'set.secPrivacy' && (
                <p className="mt-2 px-1.5 text-[12px] leading-snug" style={{ color: MUTED }}>
                  {lbState === 'guest'
                    ? t('reader.leaderboardAccount')
                    : t('reader.leaderboardNote')}
                </p>
              )}
              {section.titleKey === 'set.secPrivacy' && (lbError || lbState === 'error') && (
                <div className="mt-1 flex items-center gap-3 px-1.5">
                  <p role="alert" className="text-[12px] font-semibold leading-snug" style={{ color: '#DC2626' }}>
                    {lbState === 'error' ? t('diag.failed') : t('set.leaderboardError')}
                  </p>
                  <button
                    type="button"
                    data-testid="settings-leaderboard-retry"
                    onClick={() => void retryLeaderboard()}
                    className="min-h-12 rounded-full px-3 text-[13px] font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                    style={{ color: INK }}
                  >
                    {t('common.retry')}
                  </button>
                </div>
              )}
            </section>
          ))}

          {/* No Data Usage dialog any more: it is a full screen in
              the stack (commit E). */}
        </div>
      )}
    </div>
  );
}
