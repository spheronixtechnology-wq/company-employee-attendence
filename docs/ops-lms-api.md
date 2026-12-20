# LMS link for the Ops Portal (Phase 5)

The Ops Portal can confirm content uploads in the Spheronix Learning Portal instead of relying on
the Jira ticket. Add one read-only endpoint to the LMS (`spheronix-lms/spheroix-lms`, Express 5 + Prisma).

## Endpoint
```
GET /api/ops/uploads?userEmail=navya@spheronixtechnology.in&from=2026-12-21&to=2026-12-21
x-api-key: <LMS_API_KEY>
```
Response:
```json
{ "uploads": [ { "id": "c1x9", "title": "JS arrays: practice set 2", "kind": "assignment", "uploadedAt": "2026-12-21T11:20:00.000Z" } ] }
```
- `from` / `to` are days in Asia/Kolkata, inclusive.
- Match the uploader by email (the same email as in the attendance app).
- Return content metadata only. No student data.

## Example (Express + Prisma)
```js
router.get('/api/ops/uploads', requireOpsKey, async (req, res) => {
  const { userEmail, from, to } = req.query;
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${to}T23:59:59.999+05:30`);
  const rows = await prisma.content.findMany({
    where: { createdBy: { email: String(userEmail) }, createdAt: { gte: start, lte: end } },
    select: { id: true, title: true, type: true, createdAt: true },
  });
  res.json({ uploads: rows.map((r) => ({ id: r.id, title: r.title, kind: r.type, uploadedAt: r.createdAt })) });
});
```
Adjust `prisma.content` and field names to the LMS schema.

## Switch it on
1. Put `LMS_API_BASE_URL` and `LMS_API_KEY` in `apps/api/.env`.
2. Ops Settings: `integrations.lms.mode` = `live`. Use "Test" on the Connections page.
3. Change the content rule in `verification.rules` from
   `["jira.done", "lead.approved"]` to `["lms.uploaded", "lead.approved"]`.
