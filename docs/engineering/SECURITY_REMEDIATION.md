# Security fixes (Milestone 1)

Each row is a weakness that was found in the code, and the test that shows it is closed.

**How the proof works.** The same 100 tests were run on the code before and after the changes.
Before: 62 failed (listed in `evidence/milestone-1-before.txt`). After: all passed. The other 38 passed both times. They cover normal use and
weaknesses the developer had already closed. Tests added later were checked by putting the fault back and
watching them fail, where the notes below say so.

Test files are in `apps/api/tests/security/`. Browser tests are in `e2e/tests/security.spec.js`.

Status words: **COMPLETED** means fixed with a passing test. **PARTIALLY COMPLETED** means something is still open, and it is named.

## Sign-in

| ID | Weakness | Now | Test | Status |
|---|---|---|---|---|
| S-01 | A password could be changed without the current one, weak passwords were accepted, and other sessions stayed open | The current password is required, with at least 8 characters including a letter and a number. Every other session ends and this one stays signed in | `signIn.api`: "Changing the password" | COMPLETED |
| S-02 | An admin password alone opened the admin website | Admins must use an authenticator app. A code works once. Ten recovery codes, each usable once, are stored only as hashes | `signIn.api`: "Two-step login"; browser: "a new admin sets up two-step login" | PARTIALLY COMPLETED, see R-01 |
| S-03 | Authenticator secrets were stored readable | Encrypted with `MFA_ENCRYPTION_KEY` (AES-256-GCM). Without the key the API still works and warns at start | `signIn.api`: "stores nothing readable" | COMPLETED once the key is set |
| S-04 | Codes could be guessed from many addresses | Limited per account as well as per address | `signIn.api`: "guessing codes is limited per account" | COMPLETED |
| S-05 | The answer to a wrong password showed whether an account was deactivated | The same answer in every case | `signIn.api`: "a wrong password gives the same answer" | COMPLETED |
| S-06 | A person who was signed out kept receiving live updates | The live connection checks the session | `signIn.api`: "Live updates" | COMPLETED |
| S-07 | **Found while testing.** Limits counted correct sign-ins and used the office's shared address. The 21st person to sign in within 15 minutes was locked out, and the whole office shared 300 requests | Sign-in limits count only wrong answers. Request limits count per signed-in person | `officeNetwork.api`. With the causes put back, 2 of the 4 tests fail. The other 2 check that guessing is still stopped | COMPLETED |

## Who may do what

| ID | Weakness | Now | Test | Status |
|---|---|---|---|---|
| A-01 | Most switches on the Manager Permissions screen were not checked by the API | 13 permissions in one list, checked on the server. If the check itself fails, the answer is no | `permissions.api`: "... controls ..." for 22 routes; `managerPermissions.test.js` fails if a switch has no check | COMPLETED |
| A-02 | Any manager could change the check-in method, offices and Wi-Fi for the whole company | Admins only, unless an admin gives a manager "Edit check-in settings" | `permissions.api`: "a manager with no saved permissions"; browser: "only after an admin allows it" | COMPLETED |
| A-03 | Managers could see and decide overtime of other teams, and a manager without a team saw people | Own team only, unless "See all departments" is on | `permissions.api`: "A manager only acts on their own team" | COMPLETED |
| A-04 | Several approvals at the same moment were counted more than once | Each decision counts once | `permissions.api`: "several approvals of one leave request" | COMPLETED |
| A-05 | Editing a work log could change attendance times, which affect pay | Needs "Edit attendance times", which is off by default | `permissions.api`: "editing a work log" | COMPLETED |
| A-06 | A manual approval for a past day was saved as 15:00 Indian time | Saved as 09:30 Indian time. Old records were not changed | `permissions.api`: "recorded as 09:30" | COMPLETED |

## Checking in

| ID | Weakness | Now | Test | Status |
|---|---|---|---|---|
| C-01 | The phone chose the check-in method | The server decides: the main method, plus backups that an admin allows | `checkIn.api`: "The company decides how people check in" | COMPLETED |
| C-02 | A phone could send `autoCheckOut` and skip the location check and the daily log | The API ignores it | `checkIn.api`: "autoCheckOut" | COMPLETED |
| C-03 | A made-up address header passed the office Wi-Fi check. This was still so on `main` and was already fixed in the developer's own work | Only the address added by our own proxy counts | `checkIn.api`: "Office Wi-Fi". Two of these tests fail on `main` | COMPLETED, but see R-02 |
| C-07 | **Found while testing.** On the Wi-Fi screen, **Auto-configure** and the detected addresses were those of the server. On a cloud server that would keep the office out, and could let everybody in | It suggests the address of the person looking. The server's own network is used only when the server is in the office | `checkIn.api`: "the Wi-Fi screen suggests the address". It failed before the fix | COMPLETED, see the action below |
| C-04 | Two taps at the same moment could save two records or start two breaks | One action at a time per person per day. The database also refuses a second record | `checkIn.api`: "Several taps at the same moment" | COMPLETED in code. The live database needs the index step |
| C-05 | A fingerprint proof could be requested without naming the phone, and was forgotten when the API restarted | It belongs to one person and one phone, works once and survives a restart | `checkIn.api`: "Fingerprint proof" | PARTIALLY COMPLETED, see R-03 |
| C-06 | A check-in, with its location, was sent to managers outside the team and written to the log | Own team only, without location or address, and not logged | `checkIn.api`: "announced to its own team only" | COMPLETED for check-ins, see R-05 |

**C-07 needs an action from you.** Open the Wi-Fi settings on the live system and compare the allowed addresses with the
office's real address. Remove any that belong to the server.

## The API and its scripts

| ID | Weakness | Now | Test | Status |
|---|---|---|---|---|
| P-01 | Database operators in a request, such as `?status[$ne]=x`, reached the query, and search text was used as a pattern | Refused, and search text is plain text | `checkIn.api`: "Whole API" | COMPLETED |
| P-02 | `/uploads` was public | Removed. Files are opened with signed links that expire | `checkIn.api`: "the uploads folder is not public" | COMPLETED |
| P-03 | `localhost` websites were trusted in production | Development only | `checkIn.api`: "localhost is only allowed outside production" | COMPLETED |
| P-04 | `seed.js` had a default admin password and reset the admin account each time | You must choose a password and name the database. The password is never printed, and existing accounts are never changed | `scripts`: "seed.js" | COMPLETED |
| P-05 | Three more seed scripts set passwords written in the code on company addresses, in any database | Test databases only, your own password, and existing accounts are left alone | `scripts`: "sample accounts". With the old scripts put back, both tests fail | COMPLETED |
| P-06 | Error answers could show internal details | A general message for unexpected errors | No separate test | COMPLETED, not separately tested |

**P-05 needs an action from you.** The old passwords stay in the git history. If these scripts were ever run on the live
database, the accounts `employee@`, `manager@` and `employee1@` to `employee5@spheronixtechnology.in`
may still have them. Check those accounts and give any that exist a new password. The same goes for the
admin account made by the old `seed.js`.

## Dependencies

`npm audit fix` was run without `--force`, so only compatible versions changed.

| Part | Before | After |
|---|---|---|
| API | 35 (4 critical, 4 high) | 32 (4 critical, 4 high) |
| Admin | 12 (1 critical, 7 high) | 6 (1 critical, 3 high) |
| Manager | 12 (1 critical, 7 high) | 6 (1 critical, 3 high) |
| Employee | 12 (1 critical, 6 high) | 5 (1 critical, 2 high) |
| Phone app | 23 (2 critical, 7 high) | Not changed |

**On 22 December** the websites went to 0. The API still has:

| Package | Why it matters here | What would close it |
|---|---|---|
| `mongodb`, through `mongoose` 8 (critical) | Someone who controls DNS could redirect database traffic. The driver is now 6.22, which closes a second fault, where a timeout could show another person's reply | Mongoose 9, after a full test with real MongoDB |
| `unzipper` and `uuid`, through `exceljs` | Used only to write files, not to open them | A new `exceljs` |
| `@simplewebauthn/server` 10 (low) | Certificates of the passkey maker are not checked fully | Version 14 |

The phone app went from 2 critical faults to none with compatible updates. 21 entries are left (13 high), nearly all in Expo's build tools. They need a new Expo version.

## Found and closed on 22 December

| Problem | Fix |
|---|---|
| A manager could write a daily log for himself that changed his own hours, and give himself comp-off | Only for people the manager manages |
| Check-out without a phone identity was accepted from someone with a registered phone | Refused, as for check-in |
| A reset link stayed valid after an admin changed the email or ended the sessions | Links are cancelled |
| A link in an employee's Word file could run a script as the manager who clicked it in the preview | The preview is a closed frame in which nothing can run |

## Risks that remain

| ID | Risk | What would close it |
|---|---|---|
| R-01 | Admin sessions opened before the update stay valid without a code for up to 7 days. "Change your temporary password" is enforced by the three websites, not by the API or the phone app | Sign admins out at the deployment. Add an API check and a phone screen |
| R-02 | The Wi-Fi check needs the real visitor address, and that depends on the hosting. The planned AWS Nginx file sent website calls through two proxies, so the API would have seen the server's own address. The file is corrected but **has not been tried on a server**. Render has not been checked either | After deploying, follow "Check the office address" in the deployment guide |
| R-03 | For fingerprint check-in on the phone app, the API still trusts the phone when it says the scan succeeded | Device attestation, which needs a phone app release |
| R-04 | Any employee can ask the API for the current office QR code, because the employee website is also the QR display. Someone at home could use it. **NEEDS APPROVAL**: closing it means a separate login for the display | Your decision |
| R-06 | The server now checks a report that someone left, but the position in it still comes from the phone. A changed phone app could invent one. Leaving also closes the day without a daily log; the managers are told | Device attestation, as for R-03 |
| R-07 | Other maintenance scripts in `apps/api/src/scripts` do not ask for the database name yet | Milestone 3 |
| R-08 | Limits are kept in memory. That is right for one API process, but not for several | A shared store, if the API is ever scaled out |
