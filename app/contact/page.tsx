// app/contact/page.tsx — Contact (rebuilt 2026-11-25 in the new app
// design: light grey, white cards, back button to Home). The form
// itself is unchanged (Formspree POST). The "How Can We Help You?"
// and "Common Reasons" sections used to live in the layout — they
// are now in the page, below the form.
'use client';

import { useT } from '../hifz/lib/i18n';
import { useState } from 'react';
import TrustShell from '../components/TrustShell';

const SUBJECTS = [
  'General Question',
  'Bug Report',
  'Feature Suggestion',
  'Islamic Question',
  'Partnership / Collaboration',
  'AdSense / Business',
  'Other',
];

const INPUT =
  'w-full rounded-xl border border-[#E5E7EB] bg-[#F8F8F8] px-4 py-3 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#15803D]/30';

export default function Contact() {
  const t=useT();
  const topics=t('deep.topics').split('/');
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '' });
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name || !form.email || !form.message) return;
    setStatus('sending');
    try {
      const res = await fetch('https://formspree.io/f/xpqbybvq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          subject: form.subject,
          message: form.message,
          _replyto: form.email,
        }),
      });
      if (res.ok) {
        setStatus('sent');
        setForm({ name: '', email: '', subject: '', message: '' });
      } else {
        setStatus('error');
      }
    } catch {
      setStatus('error');
    }
  }

  return (
    <TrustShell title="Contact Us">
      <div className="space-y-4">
        <p className="text-center text-xs text-[#6B7280]">{t('deep.reply')}</p>
        {/* Audit m9: the only published address lived in the Terms.
            Show it here too — the form is not the only way to reach us. */}
        <p className="text-center text-sm text-[#6B7280]">
          {t('deep.email')}{' '}
          <a href="mailto:contact@iloveislam.life" className="font-semibold text-[#15803D] underline">
            contact@iloveislam.life
          </a>
        </p>

        {/* The form — instantly visible */}
        <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          {status === 'sent' ? (
            <div className="py-12 text-center">
              <p role="status" className="text-lg font-bold">JazakAllah Khair!</p>
              <p className="mt-2 text-sm text-[#6B7280]">{t('deep.reply')}</p>
              <button
                type="button"
                onClick={() => setStatus('idle')}
                className="mt-4 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D]"
              >
                {t('deep.another')}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="support-name" className="mb-1.5 block text-xs font-medium text-[#475569]">{t('deep.name')} *</label>
                  <input
                    type="text"
                    required
                    id="support-name" autoComplete="name" value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Ahmed / Fatima..."
                    className={INPUT}
                  />
                </div>
                <div>
                  <label htmlFor="support-email" className="mb-1.5 block text-xs font-medium text-[#475569]">{t('deep.email')} *</label>
                  <input
                    type="email" dir="ltr"
                    required
                    id="support-email" autoComplete="email" value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="your@email.com"
                    className={INPUT}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="support-subject" className="mb-1.5 block text-xs font-medium text-[#475569]">{t('deep.subject')}</label>
                <select
                  id="support-subject" value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                  className={INPUT}
                >
                  <option value="">{t('deep.subject')}</option>
                  {SUBJECTS.map((s,i) => (
                    <option key={s} value={s}>
                      {topics[i]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="support-message" className="mb-1.5 block text-xs font-medium text-[#475569]">{t('deep.message')} *</label>
                <textarea
                  required
                  id="support-message" value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                  placeholder={t('deep.message')}
                  rows={5}
                  className={`${INPUT} resize-none`}
                />
              </div>

              {status === 'error' && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600">
                  {t('ssm.retry')} · {t('deep.email')}{' '}
                  <a href="mailto:contact@iloveislam.life" className="underline">
                    contact@iloveislam.life
                  </a>
                </div>
              )}

              <button
                type="submit"
                disabled={status === 'sending'}
                className="w-full rounded-full bg-[#102E26] py-3.5 text-sm font-semibold text-white transition hover:bg-[#15803D] disabled:opacity-60"
              >
                {status === 'sending' ? t('common.loading') : t('deep.send')}
              </button>

              <p className="text-center text-xs text-[#525E69]">{t('deep.private')}</p>
            </form>
          )}
        </div>

        <p className="rounded-xl bg-white p-5 text-sm leading-relaxed">{t('deep.bug')}</p>

        {/* Website SEO/help prose (v2.0 app declutter dropped it;
            the public contact page keeps it, marked lang=en). */}
        {/* How can we help — moved in from the old layout. */}
        <div lang="en" dir="ltr" className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <h2 className="text-lg font-bold">How Can We Help You?</h2>
          <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
            We welcome all feedback, questions, and suggestions from our community. Whether you have found a bug in
            the app, want to suggest a new feature, have a question about how the coach works, or simply want to share
            your experience — we would love to hear from you. Our team reads every message personally and strives to
            respond within 48 hours.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">
            I Love Islam is built for the Ummah. Many features and improvements have come directly from user
            suggestions. Your feedback helps us make this app better for Muslims worldwide. Do not hesitate to reach
            out — no question is too small, and every suggestion is valued.
          </p>
        </div>

        <div lang="en" dir="ltr" className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <h3 className="text-base font-bold">Common Reasons to Contact Us</h3>
          <div className="mt-3 space-y-2 text-sm leading-relaxed text-[#6B7280]">
            <p>
              <strong className="text-[#111827]">Bug Reports:</strong> If the app is not working correctly, please
              describe what happened, which device and browser you are using, and any error messages you see.
              Screenshots are very helpful.
            </p>
            <p>
              <strong className="text-[#111827]">Feature Suggestions:</strong> Have an idea for a new feature? We are
              always looking to improve the app based on community needs.
            </p>
            <p>
              <strong className="text-[#111827]">Content Corrections:</strong> If you notice any Quranic text,
              translation or reference that needs correction, please let us know with the correct source.
            </p>
            <p>
              <strong className="text-[#111827]">Partnership Inquiries:</strong> If you represent an Islamic
              organization, mosque, or educational institution and would like to collaborate, we are open to
              discussions.
            </p>
          </div>
        </div>

        <p lang="ar" dir="rtl" className="font-quran text-center text-xl">بسم الله الرحمن الرحيم</p>
      </div>
    </TrustShell>
  );
}
