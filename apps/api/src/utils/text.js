/** Makes typed text safe inside a regular expression, and caps its length. */
const escapeRegex = (text, max = 100) => String(text ?? '').slice(0, max).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { escapeRegex };
