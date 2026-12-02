'use client';

/**
 * app/hifz/components/MicDevicePicker.tsx — optional microphone
 * selection (mic round 2, capture job).
 *
 * Renders NOTHING unless more than one audio-input device is
 * available — a phone with one mic never sees a picker. When several
 * inputs exist (built-in mic + headset, USB mic, Bluetooth), the user
 * can pick one; the choice is stored in settings (`micDeviceId`) and
 * applied to the next tap via the adapter's module-level selection
 * (lib/tilawa.ts `setSelectedMicDeviceId`) — the OS default is used
 * whenever nothing is picked.
 *
 * The picker never requests microphone permission itself: it only
 * enumerates. Labels are empty until permission has been granted
 * once (the first take's tap), so before that the options read
 * "Microphone 1/2" — still pickable, and the labels fill in on the
 * next render (devicechange + remount after a take). A stored device
 * that is no longer connected is shown as such instead of silently
 * switching the user to another mic.
 */

import { useEffect, useState } from 'react';
import { listMicrophones, setSelectedMicDeviceId } from '../lib/tilawa';
import { loadSettings, saveSettings } from '../progress';

export default function MicDevicePicker({
  className,
  showSingleNotice = false,
}: {
  className?: string;
  /**
   * When true (Settings), say so explicitly when only one mic exists
   * instead of rendering nothing — the screen should still confirm
   * which mic is in use. In the coach/reader the picker stays
   * invisible on a single-mic phone (default false).
   */
  showSingleNotice?: boolean;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[] | null>(null);
  const [selected, setSelected] = useState<string>('');

  useEffect(() => {
    let alive = true;
    // Apply the stored choice synchronously on mount (null = OS
    // default) so even a tap in the first milliseconds prepares with
    // it; the async enumeration below re-applies the same value.
    setSelectedMicDeviceId(loadSettings().micDeviceId ?? null);
    const refresh = async () => {
      const list = await listMicrophones();
      if (!alive) return;
      setDevices(list);
      // Apply the stored choice (null = OS default) so the next tap
      // prepares with it even if this picker never renders a change.
      const stored = loadSettings().micDeviceId ?? null;
      setSelectedMicDeviceId(stored);
      setSelected(stored ?? '');
    };
    void refresh();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    md?.addEventListener?.('devicechange', refresh);
    return () => {
      alive = false;
      md?.removeEventListener?.('devicechange', refresh);
    };
  }, []);

  if (!devices || devices.length <= 1) {
    if (!showSingleNotice || !devices) return null;
    return (
      <p className={className ?? 'mt-1 text-xs text-[#5b6b62]'}>
        Only one microphone was found on this device — the system default is used.
      </p>
    );
  }

  const stored = selected || null;
  const storedMissing = stored !== null && !devices.some((d) => d.deviceId === stored);

  const onChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value === '' ? null : e.target.value;
    setSelected(id ?? '');
    setSelectedMicDeviceId(id);
    saveSettings({ ...loadSettings(), micDeviceId: id });
  };

  return (
    <label className={className ?? 'mt-3 flex max-w-full flex-col items-center gap-1 text-xs text-[#5b6b62]'}>
      <span className="font-semibold">Microphone</span>
      <select
        value={selected}
        onChange={onChange}
        aria-label="Choose microphone"
        className="min-h-10 max-w-full rounded-full border border-[#E5E7EB] bg-white px-3 py-2 text-sm font-semibold text-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
      >
        <option value="">System default</option>
        {devices.map((d, i) => (
          <option key={d.deviceId || `mic-${i}`} value={d.deviceId}>
            {d.label || `Microphone ${i + 1}`}
          </option>
        ))}
        {storedMissing && (
          <option value={stored}>Previously selected microphone (not connected)</option>
        )}
      </select>
    </label>
  );
}
