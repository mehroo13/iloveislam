// Server-safe Arabic normalisation (no React/client imports).

export function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeArabic(raw: string): string {
  if (typeof raw !== 'string') return '';
  return normalizeDigits(raw)
    .replace(/ٰ/g, 'ا')
    .replace(/[ـً-ٟۖ-ۭ࣓-ࣿ‌‍‎‏]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىیےئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[ہھۃۀ]/g, 'ه')
    .replace(/ک/g, 'ك')
    .replace(/[^\u0600-\u06FF0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
