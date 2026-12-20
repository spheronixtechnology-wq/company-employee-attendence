# CI starter for a Node project (made for the LMS)

1. Copy the `.github` folder into the other repo.
2. In `.github/workflows/ci.yml`, set the three folders under "Fill in for your project".
3. Open a pull request. Yellow warnings list what is not set up yet; nothing else needs to be ready first.

Scripts it looks for in `package.json`: `seed:test`, `lint`, `test`, `build`. **A skipped step checks nothing**, so treat the
warnings as a to-do list. For the LMS the plan asks for `seed:test`, unit tests for login, enrolment and code-run grading,
and 10 Playwright journeys.

On a private repo with GitHub Free, a red check warns but cannot block the merge.
