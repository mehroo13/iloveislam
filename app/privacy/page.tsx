// app/privacy/page.tsx — Privacy Policy (rebuilt 2026-11-25 in the
// new app design: light grey, white cards, back button to Home).
// Rewritten 2026-12-03 (SEO + privacy audit, findings F1–F15): the old
// copy made false claims — "we do not collect personal data" (hero),
// "audio is never transmitted or stored" (§4), "your browser talks
// only to iloveislam.life" (§5) — and never named GA4, the AdSense
// stack, Formspree, Tilawa, or the full storage inventory. This version
// says what the site actually does. Wording only — no layout change.
// Audio default (owner decision 2026-12-03): recordings stay saved on
// the device by default (saveAudio: true); the policy says so honestly
// instead of flipping the default. The §3 "Delete ALL removes all of
// it" promise is kept by the Delete ALL fix in the same push (it also
// deletes hifz_script_v1, hifz_challenges_v1 and the ili-hifz-outbox
// database). The §6/§8 withdrawal wording is backed by the
// Settings → Privacy control in the same push. Updated 2026-12-18
// (v1.35): scope now website + Android app, local inventory names
// the learning profile / FSRS schedule / recognition reports /
// planner / backup file, advertising names AdMob, UMP consent and
// the advertising ID. The all-ages wording in section 9 is
// unchanged (owner decision pending — Play target audience is 13+).
import TrustShell from '../components/TrustShell';

const sections = [
  {
    title: '1. Overview',
    content:
      'I Love Islam ("we", "our") is committed to protecting your privacy. This Privacy Policy explains how we handle information when you use our website at iloveislam.life and our Android app, I Love Islam. It covers both: where the website and the app differ, the text says so.',
  },
  {
    title: '2. Data We Do NOT Collect',
    content:
      'We do not require you to create an account. We do not ask for your name, email address, phone number, or any personal information to use the Hifz app. Your recitation audio is processed on your device and never uploaded by the app. Your memorisation progress, streak and mistake log live only in your own browser, unless you choose to create an optional account to back them up (see section 4). Voice Search is the one exception: on Chrome and Edge, your spoken search is sent to your browser\u2019s speech service to be transcribed — see section 5.',
  },
  {
    title: '3. Local Storage',
    content:
      'The Hifz app saves your progress, settings and mistake log on your own device, in local storage and in an on-device database (IndexedDB), including your recitation recordings (see section 4). As a guest this data never leaves your device and is never sent to our servers. The local inventory also includes: your goals, sessions, test history, recent searches, bookmarks, reading and listening positions, reminders and your saved prayer city; your private learning profile (personalised-revision preferences, the Smart (FSRS) revision schedule and the classic weak-ayah book); any recognition issues you report (the ayah or word, when and where you reported it — kept only so the app can exclude it from practice and show it back to you); your practice planner, saved plan, display preferences and tafsir study notes and bookmarks; and, if you create one, your backup file, which stays wherever you choose to keep it — a plain backup file can be read by anyone who has it, and an encrypted backup can only be opened with its password, which we cannot recover for you. Your browser or the app may also keep cached pages, fonts and downloaded packs for offline use. You can clear local data at any time by clearing your browser data, or from the Settings page, where "Delete ALL" removes all of it from this device.',
  },
  {
    title: '4. Optional Account & Cloud Backup',
    content:
      'Creating an account is entirely optional — every feature of the Hifz app works without one. If you choose to create an account (Settings → Account & backup), we store your email address, your chosen display name, and your progress records: which surahs and ayahs you have memorised, your goals, bookmarks, test results and attempts, mistake records, reading location and settings, so your progress follows you to other devices. Signing up sends you a confirmation email. If you switch on the leaderboard, your display name, memorised-ayah count and streaks are visible to anyone who opens the leaderboard — your email is never shown. You can delete your progress on this device, or delete your account and its cloud backup entirely, from Settings → Account & backup. Deleting your account removes your email and all of your stored progress records. Your voice: recitation checking happens on your device, and the app never uploads your recitation audio. Your recordings ARE stored on your device by default, so you can listen back to a take and share one if you choose — they stay on your device unless you press Share. You can turn recording off in Settings, and "Delete All Audio Data" removes the recordings only. The microphone is only used while a voice feature (recitation check or voice search) is running.',
  },
  {
    title: '5. Third-Party Services',
    content:
      'Quran text, translations, tafsir and reciter audio come through the Quran.com API, requested from our own server. Your browser also talks directly to a small number of other services, and we do not send them personal data beyond what each service needs to work: Tilawa (tilawa.dev) for the on-device recitation-checking model; verses.quran.com for reciter audio; jsDelivr for translation text; Supabase for optional accounts and cloud backup; Formspree for messages sent through the contact form; Resend for confirmation emails; and, only after you accept cookies, Google Analytics and Google AdSense (see sections 6–8). Voice Search uses your browser\u2019s built-in speech recognition where available — on Chrome and Edge that sends your spoken words to Google\u2019s speech service to be transcribed; it is not transcribed on your device. These services have their own privacy policies.',
  },
  {
    title: '6. Analytics',
    content:
      'We use Google Analytics 4 (measurement ID G-4BDTXNC58M) to understand how many people visit our site and which parts of the Hifz app are most used. It runs only after you accept cookies — if you decline, no analytics loads at all. It records a pseudonymous visitor ID, the pages you visit, and device information such as screen size; it does not include your recitation audio or the words you missed. You can withdraw your consent at any time from Settings → Privacy, which re-opens the cookie choice.',
  },
  {
    title: '7. Advertising',
    content:
      'The Android app displays a bottom banner advertisement through Google AdMob. Where consent is required, Google\u2019s User Messaging Platform (UMP) shows the consent message in the app before personalised ads are served, and you can change that choice in the app\u2019s privacy options where offered. The ad service may collect and use your device\u2019s advertising ID, approximate location derived from your IP address, and ad interaction data, under Google\u2019s own privacy policy; it does not receive your recitation audio, progress, mistake log, learning profile or recognition reports from us. The website may display advertisements through Google AdSense. Google may use cookies to serve ads based on your prior visits to this website or other websites. You can opt out of personalized advertising by visiting Google\u2019s Ad Settings, and you can reset or delete your advertising ID in your Android settings. Note: accepting cookies already loads Google\u2019s ad services on this site before any website ad is shown; declining cookies loads none of it.',
  },
  {
    title: '8. Cookies',
    content:
      'We use minimal cookies. Your language preference and scroll position are stored in your browser\u2019s local storage, not in cookies. After you accept cookies, Google sets analytics cookies (_ga) and may set advertising cookies, and a DoubleClick ad request may fire even before an ad is shown. Signing in also keeps a session so you stay signed in. Your cookie choice itself is remembered on your device. You can change or withdraw your choice at any time from Settings → Privacy, or by clearing your browser data.',
  },
  {
    title: "9. Children's Privacy",
    content:
      'Our site is suitable for all ages. We do not ask for your age, and we have no age check on the site, so we cannot tell whether a visitor is under 13. If you are a parent and you do not want your child\u2019s data collected, please do not let them accept cookies or create an account, and write to us at contact@iloveislam.life and we will delete any account and its records.',
  },
  {
    title: '10. Contact Form',
    content:
      'If you write to us through the contact form, we collect the name, email address, subject and message you type, and send them to Formspree (formspree.io), which delivers the message to us. We use it only to reply to you.',
  },
  {
    title: '11. Changes to This Policy',
    content:
      'We may update this Privacy Policy from time to time. Any changes will be posted on this page with an updated date.',
  },
  {
    title: '12. Contact',
    content:
      'If you have any questions about this Privacy Policy, please write to us at contact@iloveislam.life — we aim to reply within 48 hours — or through the contact form on this site. I Love Islam is run as an ongoing charity (sadaqah jariyah); there is no registered company name to list here.',
  },
];

export default function Privacy() {
  return (
    <TrustShell title="Privacy Policy">
      <div className="space-y-4">
        {/* Hero */}
        <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 text-center shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <h2 className="text-2xl font-bold">Your Privacy is Protected</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#6B7280]">
            Your Hifz app works without an account. As a guest, we do not ask for your name, email address, phone number, or any personal information to use it. If you choose to create an optional account, or write to us through the contact form, we collect only what those choices need — see sections 4 and 10 below.
          </p>
          <p className="mt-2 text-xs text-[#9CA3AF]">Last updated: 18 December 2026</p>
        </div>

        {/* Sections */}
        {sections.map((section) => (
          <div
            key={section.title}
            className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
          >
            <h3 className="text-base font-bold">{section.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">{section.content}</p>
          </div>
        ))}

        <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 text-center shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
          <p className="font-quran text-xl text-[#111827]">بسم الله الرحمن الرحيم</p>
          {/* Audit m7: the "Made with love…" tagline also lives in the
              TrustShell site footer below — it was rendered twice. */}
        </div>
      </div>
    </TrustShell>
  );
}
