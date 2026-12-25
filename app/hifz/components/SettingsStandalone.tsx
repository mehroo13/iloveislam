// app/hifz/components/SettingsStandalone.tsx — v1.32 settings
// unification. The /hifz/settings route renders THE SAME
// ReaderSettings surface as the dashboard gear and the reader gear
// (same theme/background/icons/sections/sub-screens), wired to the
// shared settings document instead of live reader state. The old
// duplicate SettingsClient implementation is deleted; every entry
// point lands on this one surface. Back returns to the dashboard
// (reader with Dashboard open), preserving the previous behaviour.
'use client';

import { useEffect, useState } from 'react';
import ReaderSettings, { type SettingsScreenId } from './ReaderSettings';
import { loadSettings, saveSettings, type HifzSettings } from '../progress';
import { editionFromSettings, linesPerPageForEdition, scriptForEdition } from '../lib/mushaf-edition';
import { readPageFlow, writePageFlow, type PageFlow } from '../lib/page-flow';
import type { ReaderLayoutMode } from '../lib/layout-mode';
import { readReaderSavedPos, writeReaderSavedPos } from '../lib/reader-position';
import { getScriptPref } from '../lib/script';

const SCREENS: SettingsScreenId[] = [
  'recitation', 'listening', 'reciters', 'hiddenVerses', 'marking',
  'language', 'theme', 'reminders', 'mistakeFeedback', 'sessionStartStop',
  'droppedConnection', 'testingMode', 'translations', 'tafsir',
  'mushafLayout', 'mushafType', 'dataUsage', 'credits', 'aiPersonalisation',
  // 'deleteAudio' deliberately not deep-linkable from Features.
];

export default function SettingsStandalone() {
  const [settings, setSettings] = useState<HifzSettings | null>(null);
  const [initialScreen, setInitialScreen] = useState<SettingsScreenId | null>(null);
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('screen');
      if (q && (SCREENS as string[]).includes(q)) setInitialScreen(q as SettingsScreenId);
    } catch { /* main settings screen */ }
  }, []);
  const [pageFlow, setPageFlow] = useState<PageFlow>('continuous');
  const [layoutMode, setLayoutMode] = useState<ReaderLayoutMode>('text');
  useEffect(() => {
    try { setSettings(loadSettings()); } catch { setSettings(null); }
    try { setPageFlow(readPageFlow()); } catch { /* default */ }
    try { const pos = readReaderSavedPos(847); if (pos?.layout) setLayoutMode(pos.layout as ReaderLayoutMode); } catch { /* default */ }
  }, []);
  const update = (patch: Partial<HifzSettings>) => {
    setSettings((prev) => {
      const next = { ...(prev ?? loadSettings()), ...patch };
      try { saveSettings(next); } catch { /* session only */ }
      return next;
    });
  };
  if (!settings) return null;
  const edition = editionFromSettings(settings, getScriptPref());
  return (
    <div className="fixed inset-0" style={{ backgroundColor: 'var(--reader-bg)' }}>
      <ReaderSettings
        open
        initialScreen={initialScreen}
        onClose={() => window.location.assign('/?dashboard=1')}
        onTestYourself={() => window.location.assign('/hifz/test')}
        hideVerses={settings.hideVerses ?? false}
        onToggleHideVerses={() => update({ hideVerses: !(settings.hideVerses ?? false) })}
        detectMistakes={settings.detectMistakes ?? true}
        onToggleDetectMistakes={(v) => update({ detectMistakes: v })}
        hideMarkers={settings.hideAyahMarkers ?? false}
        onToggleHideMarkers={(v) => update({ hideAyahMarkers: v })}
        mistakeMarkingOn={settings.highlightMistakes ?? true}
        onToggleMistakeMarking={(v) => update({ highlightMistakes: v })}
        similarOn={settings.colorSimilarPhrases ?? false}
        onToggleSimilar={(v) => update({ colorSimilarPhrases: v })}
        tajweedOn={settings.tajweedColors ?? true}
        onToggleTajweed={(v) => update({ tajweedColors: v })}
        playSpeed={settings.playSpeed ?? 1}
        onPlaySpeedChange={(v) => update({ playSpeed: v })}
        translationId={settings.translationId}
        onSelectTranslation={(id) => update({ translationId: id })}
        tafsirId={settings.tafsirId}
        onSelectTafsir={(id) => update({ tafsirId: id })}
        layoutMode={layoutMode}
        onSelectLayout={(m) => {
          setLayoutMode(m);
          try { const pos = readReaderSavedPos(847); if (pos) writeReaderSavedPos({ ...pos, layout: m }); } catch { /* session only */ }
        }}
        pageFlow={pageFlow}
        onSelectPageFlow={(f) => { setPageFlow(f); writePageFlow(f); }}
        edition={edition}
        onSelectEdition={(id) => update({ mushafEdition: id })}
        linesPerPage={linesPerPageForEdition(edition)}
        onSelectLines={(lines) => update({ mushafLinesPerPage: lines as 13 | 15 | 16 })}
        page={1}
        pageVerses={null}
        script={scriptForEdition(edition)}
        saveAudio={settings.saveAudio ?? true}
        onToggleSaveAudio={(v) => update({ saveAudio: v })}
      />
    </div>
  );
}
