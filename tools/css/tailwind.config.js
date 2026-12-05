// The palette is one set of CSS variables, defined in public/theme.css and read
// here, so a Tailwind utility and a hand-written rule cannot drift apart.
// <alpha-value> is what makes bg-app-sage/40 work against a variable.
const c = (name) => `rgb(var(--rgb-${name}) / <alpha-value>)`;

module.exports = {
  // Only the child's page uses Tailwind; both dashboards are plain CSS.
  // Tailwind scans these files as raw text, so a class written inside a JS
  // string literal is found — but one ASSEMBLED at run time ('ol-digit--' + n)
  // never can be. Keep utilities written out in full.
  content: ['../../public/index.html'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Plus Jakarta Sans"', 'sans-serif'] },
      colors: {
        app: {
          canvas: c('canvas'), cream: c('cream'), card: c('card'), border: c('border'),
          dark: c('dark'), muted: c('muted'), sage: c('sage'), sageHover: c('sage-hover'),
          sageLight: c('sage-light'), sageHighlight: c('sage-highlight'),
          peachBorder: c('peach-border'), peachBg: c('peach-bg'), peachText: c('peach-text'),
          grayBox: c('gray-box'), grayHover: c('gray-hover'), dot: c('dot'),
          ollieBg: c('ollie-bg'), ollieBorder: c('ollie-border'),
        },
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
