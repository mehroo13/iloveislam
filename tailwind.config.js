/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      /* v1.8 premium tokens, v1.9 colour values, mapped into Tailwind: one token set
         per theme lives in globals.css as CSS variables, so
         these classes follow light/dark/sepia automatically. */
      colors: {
        page: 'var(--t-page)',
        card: 'var(--t-card-bg)',
        ink: 'var(--t-ink)',
        muted: 'var(--t-muted)',
        hairline: 'var(--t-card-border)',
        chip: 'var(--t-chip-bg)',
        mintwash: 'var(--mint-wash)',
        brand: '#57D798',
        deep: '#0A3D2A',
        action: '#0B6B3A',
      },
      borderRadius: { sm: '10px', md: '16px', sheet: '24px' },
      boxShadow: { card: 'var(--shadow-card)', raised: 'var(--shadow-raised)' },
      fontFamily: { sans: ['DM Sans', 'sans-serif'] },
    },
  },
  plugins: [],
}
