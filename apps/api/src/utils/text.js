/** Makes typed text safe inside a regular expression, and caps its length. */
const escapeRegex = (text, max = 100) => String(text ?? '').slice(0, max).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 850 -> '850 m', 41702 -> '41.7 km' */
const distanceText = (metres) => {
  if (!Number.isFinite(metres)) return 'an unknown distance';
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
};

module.exports = { escapeRegex, distanceText };
