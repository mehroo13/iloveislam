// app/hifz/components/SettingsSearchBox.tsx — v1.28 adoption 3.
// One search box for both settings surfaces. Existing i18n keys
// only: common.search / dash.feat.settings / common.clear.
'use client';

import { useT } from '../lib/i18n';

export default function SettingsSearchBox({
  query,
  onQueryChange,
  testId,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  testId: string;
}) {
  const t = useT();
  const label = `${t('common.search')} — ${t('dash.feat.settings')}`;
  return (
    <div className="settings-search">
      <input
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder={label}
        aria-label={label}
        data-testid={testId}
        autoComplete="off"
      />
      {query.length > 0 && (
        <button
          type="button"
          aria-label={t('common.clear')}
          data-testid={`${testId}-clear`}
          onClick={() => onQueryChange('')}
          className="settings-search-clear"
        >
          ×
        </button>
      )}
    </div>
  );
}
