/** Tailwind is compiled at build time (it used to run in the browser from cdn.tailwindcss.com). */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          cyan: '#38bdf8',
          blue: '#0284c7',
          dark: '#080d1a',
          card: '#121c2f',
        },
      },
    },
  },
  plugins: [],
}
