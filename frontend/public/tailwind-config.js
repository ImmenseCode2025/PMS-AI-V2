// Tailwind Play CDN configuration. Must load right after
// https://cdn.tailwindcss.com. External file (not inline) so the production
// Content-Security-Policy does not need script-src 'unsafe-inline'.
tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          cyan: '#38bdf8',
          blue: '#0284c7',
          dark: '#080d1a',
          card: '#121c2f'
        }
      }
    }
  }
}
