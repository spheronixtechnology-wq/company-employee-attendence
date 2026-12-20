# Manual testing

`test-cases.csv` has the 40 most important checks (28 for the Ops Portal, 12 for the LMS). Open it in Google Sheets or import it into AIO Tests.

**For each ticket on staging**
1. Slack says "On staging, ready for testing". Open the ticket and its acceptance criteria.
2. Test what changed, plus the cases for that area.
3. If a step fails, create a Jira bug linked to the ticket, with the steps, what happened and a screenshot.
4. All passed: write "QA passed on staging" on the ticket.

**Before each production release:** run every case, fill in Result, Tester and Date, and keep the sheet. No one signs off their own work.

**In the Ops Portal:** once `modules.testing` is on, use the **Testing** page instead of the sheet. It starts with these same 40 cases.

To add a case to the sheet, edit `apps/api/src/data/test-cases.json` and run `npm run qa:csv`. The LMS cases come from the plan, not from its code, so correct them the first time you run them.

**On your own computer:** `manual-testing.md` shows how to start everything with sample data and walk through one full day.
