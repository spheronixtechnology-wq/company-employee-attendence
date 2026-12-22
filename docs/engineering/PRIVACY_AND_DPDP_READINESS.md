# Privacy, and what is still open for the DPDP Act

Written 22 December 2026. This describes the software. It is **not legal advice and does not say that the company
complies with any law**. A lawyer must review the notice, the periods and the open points below.

## What the software does now

| Topic | How it works | Where |
|---|---|---|
| Notice | Employees and managers read it once before they can use the website or the phone app, so it comes before the location is asked for. A new version is shown to everybody again | `apps/api/src/config/privacyNotice.js` |
| Record of reading | Saved per person and version. It says "I have read this". It is not consent | `PrivacyAcknowledgement` |
| Own data | A person downloads profile, attendance, leave, overtime, daily logs and devices as one file | Privacy page, `GET /api/privacy/my-data` |
| Requests | Correction, removal or question. HR answers on its own Privacy page. **Answering changes no data**: HR makes the change first | `PrivacyRequest` |
| Server log | One filter (`apps/api/src/utils/logger.js`) removes emails, passwords, keys, positions and internet addresses. **Names are not filtered**: a test refuses log lines that write them. Logs written before this update still hold what they held | `logger.js`, `tests/unit/logger.test.js` |
| Removal of positions | A job at 1:30 AM Indian time removes exact positions and internet addresses that are older than the period HR sets. Times, hours and distances stay. **Off until HR sets a period** (30 to 3650 days). HR sees the number of records first | `privacy.service.js` |

If the notice cannot be loaded, people can still check in. Attendance must not stop because of it.

## Keep the notice true

When the software starts to use something new, change the text in `privacyNotice.js` and raise `NOTICE_VERSION`.

## Questions for the lawyer

1. On which ground does the company use location and attendance data: legitimate use for employment, or consent? The
   software shows a notice and records that it was read. If consent is needed, that must be built separately, with a way to withdraw it.
2. From which day do the duties apply? Published summaries differ by one day in May 2027. Plan for the earlier one, 13 May 2027.
3. How long may positions and internet addresses be kept, and how long must attendance and pay records be kept?
4. Which languages must the notice be offered in? It is in English only.
5. Which companies process data for you (hosting, database, file storage, email, Slack, Jira), and are contracts in place?
6. Who is the privacy contact, and within how many days must a request be answered? The software sets no deadline.

## Not built

- Data of former employees is not removed automatically.
- Uploaded documents and daily logs have no removal period.
- Database backups still hold removed positions until the backups expire.
- There is no procedure for telling people about a data breach.
- The phone app shows the notice, but download and requests are only on the website.
