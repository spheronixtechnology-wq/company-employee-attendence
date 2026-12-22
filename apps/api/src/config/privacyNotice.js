/**
 * What people are told about their data, in one place, so the website and the phone app say the same.
 * Keep it true: when the code starts or stops using something, change the text here and raise
 * NOTICE_VERSION. Everybody is then asked to read the new version.
 *
 * This is a plain description of what the software does. Whether it is enough in law is for the
 * company's legal adviser (docs/engineering/PRIVACY_AND_DPDP_READINESS.md).
 */
const NOTICE_VERSION = 1;

const buildNotice = ({ company, contact, locationRetentionDays }) => ({
  version: NOTICE_VERSION,
  title: 'How your attendance data is used',
  summary: `${company} uses your location to confirm that you are at the office when you check in, while you are checked in, and when you check out. It is not used outside your working day.`,
  sections: [
    {
      title: 'Location',
      points: [
        'When you check in or out, your position is compared with the office and saved with that day.',
        'While you are checked in, the phone app follows your position to notice when you leave the office, and sends it to the server about once a minute. These positions are not saved. If you leave, you are checked out automatically and only your distance from the office is saved.',
        'The phone app stops using your location when you check out.',
        'On days when you are approved to work from home or on duty, the website checks you in without asking for or saving your position.',
      ],
    },
    {
      title: 'Phone and network',
      points: [
        'Your registered phone (its name and an ID made by the app) shows that it is really you who checks in.',
        'The internet address is saved at check-in and check-out, and compared with the office network when Wi-Fi check-in is used.',
        'Fingerprint and face checks happen on your phone. Your fingerprint or face never leaves it.',
      ],
    },
    {
      title: 'Work records',
      points: [
        'Attendance, breaks, leave, requests to work elsewhere, overtime and daily logs are kept to run attendance and pay.',
        'It is saved when you open or confirm a company announcement.',
        'If your team uses the Ops Portal, your daily plan is compared with company tools such as Jira and GitHub, and a score is worked out from it.',
      ],
    },
    {
      title: 'Who can see it',
      points: [
        'You, the managers of your team, managers whom an admin lets see all departments, and HR admins.',
        'The company HR system, when it is connected. It receives attendance records, and check-in positions only if an admin allows that for the connection.',
      ],
    },
    {
      title: 'How long it is kept',
      points: [
        locationRetentionDays
          ? `Exact positions and internet addresses are removed from attendance records after ${locationRetentionDays} days. The attendance record itself stays, because pay depends on it.`
          : 'No automatic removal is set yet for positions and internet addresses. HR can switch this on.',
      ],
    },
    {
      title: 'What you can do',
      points: [
        'Download everything the app holds about you on the Privacy page.',
        'Ask there for a correction or removal, or ask a question. HR answers on the same page.',
        ...(contact ? [`You can also write to ${contact}.`] : []),
      ],
    },
  ],
});

module.exports = { NOTICE_VERSION, buildNotice };
