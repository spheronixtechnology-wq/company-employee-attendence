const { z } = require('zod');
const { text, says } = require('./validate');

const acknowledge = z.object({ version: z.number(says('Version is required.', 'Version must be a number.')).int() });
const request = z.object({
  kind: z.enum(['correction', 'deletion', 'question'], says('Choose correction, deletion or question.')),
  message: text('Message', 1000),
});
const answer = z.object({
  status: z.enum(['done', 'declined'], says('Choose done or declined.')),
  answer: text('Answer', 1000),
});
const days = 'Days must be a whole number from 30 to 3650, or empty for no removal.';
const settings = z.object({
  contact: z.string(says('Contact must be text.')).trim().max(200, 'Contact can be at most 200 characters.').default(''),
  locationRetentionDays: z.number(says(days)).int(days).min(30, days).max(3650, days).nullable(),
});

module.exports = { acknowledge, request, answer, settings };
