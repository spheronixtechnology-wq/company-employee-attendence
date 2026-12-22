// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import plugin from 'tailwindcss/plugin';

/**
 * Pale text that is easy to read. The names of the classes stay (text-slate-400, text-amber-500 …),
 * but as text these colours are dark enough on white and light grey: at least 4.5 to 1 (WCAG AA).
 * On the dark windows the original light colours come back.
 */
const COLORS = {
  // name: [on light, on dark]
  'slate-400': ['92 105 125', '148 163 184'],
  'slate-500': ['82 96 117', '148 163 184'],
  'amber-500': ['180 83 9', '245 158 11'],
  'amber-600': ['180 83 9', '245 158 11'],
  'emerald-500': ['4 120 87', '16 185 129'],
  'emerald-600': ['4 120 87', '16 185 129'],
  'violet-500': ['124 58 237', '167 139 250'],
  'rose-500': ['207 23 67', '251 113 133'],
  'rose-600': ['207 23 67', '251 113 133'],
  'pink-600': ['190 24 93', '244 114 182'],
  'sky-500': ['3 105 161', '56 189 248'],
  'sky-600': ['3 105 161', '56 189 248'],
  'primary-500': ['3 105 161', '56 189 248'],
  'primary-600': ['3 105 161', '56 189 248'],
};
const values = (n) => Object.fromEntries(Object.entries(COLORS).map(([name, pair]) => [`--text-${name}`, pair[n]]));

const textColor = {};
for (const name of Object.keys(COLORS)) {
  const [hue, shade] = name.split('-');
  (textColor[hue] = textColor[hue] || {})[shade] = `rgb(var(--text-${name}) / <alpha-value>)`;
}

export default plugin(
  ({ addBase }) =>
    addBase({
      ':root, .bg-white, .bg-slate-50': values(0),
      '.bg-slate-800, .bg-slate-900, .from-slate-900, .from-slate-800\\/80': values(1),
    }),
  { theme: { extend: { textColor, placeholderColor: textColor } } },
);
