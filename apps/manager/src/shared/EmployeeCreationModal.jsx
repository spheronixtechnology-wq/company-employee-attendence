// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import api from '../lib/api';
import { errText } from '../ops/opsUi';
import { askFirst, notify } from './notify';
import { passwordProblem } from './passwordRule';

const isAdmin = (api.defaults.headers?.['x-portal-role'] || '') === 'admin';
const base = isAdmin ? '/admin' : '/manager';
const STEPS = ['Basic info', 'Contact details', 'Job information'];
const digits = (v) => v.replace(/\D/g, '').slice(0, 10);

// One line per box: name, label, and what is special about it. `*` at the end of a label means it must be filled in.
const FIELDS = [
  [
    { name: 'name', label: 'First name*', autoComplete: 'off' },
    { name: 'middleName', label: 'Middle name' },
    { name: 'lastName', label: 'Last name*' },
    { name: 'dob', label: 'Date of birth*', type: 'date', max: new Date().toISOString().slice(0, 10) },
    { name: 'gender', label: 'Gender*', options: ['Male', 'Female', 'Other'] },
  ],
  [
    { name: 'email', label: 'Personal email (for login)*', type: 'email' },
    { name: 'companyEmail', label: 'Company email', type: 'email' },
    { name: 'mobileNumber', label: 'Mobile number, 10 digits*', type: 'tel', clean: digits },
    { name: 'currentAddress', label: 'Current address*', wide: true, rows: 2 },
    { name: 'emergencyContactName', label: 'Emergency contact: name*' },
    { name: 'emergencyContactNumber', label: 'Emergency contact: number, 10 digits*', type: 'tel', clean: digits },
    { name: 'emergencyContactRelation', label: 'Emergency contact: relation*', hint: 'For example mother or husband' },
  ],
];

const jobFields = ({ offices, shifts, canChooseShift, teams }) => [
  ...(isAdmin ? [{ name: 'employeeId', label: 'Employee ID', hint: 'Leave empty to get the next number', clean: (v) => v.toUpperCase() }] : []),
  { name: 'department', label: 'Department*' },
  { name: 'designation', label: 'Designation*' },
  { name: 'jobType', label: 'Job type*', options: ['Full-Time', 'Part-Time', 'Intern', 'Contract'] },
  { name: 'dateOfJoining', label: 'Date of joining*', type: 'date' },
  { name: 'workLocation', label: 'Work location*', hint: 'For example office or remote' },
  { name: 'country', label: 'Country*' },
  { name: 'officeBranch', label: 'Office branch*', options: offices.map((o) => o.officeName), hint: offices.length ? undefined : 'Add an office on the Office Locations page first' },
  {
    name: 'shiftId', label: 'Working hours', disabled: !canChooseShift,
    options: shifts.map((s) => ({ value: s._id, label: `${s.name}, ${s.startTime} to ${s.endTime}` })), empty: 'Same as the team',
    hint: canChooseShift ? (shifts.length ? 'Used for lateness, absence and payroll' : 'Add shifts on the Holidays & Hours page to choose one here') : 'Set by an admin on the Holidays & Hours page',
  },
  ...(isAdmin ? [{ name: 'role', label: 'Role*', options: [{ value: 'employee', label: 'Employee' }, { value: 'manager', label: 'Manager' }, { value: 'admin', label: 'Admin' }] }] : []),
  ...(teams.length > 1 ? [{ name: 'teamId', label: 'Team*', options: teams.map((t) => ({ value: t._id || t.id, label: t.name })) }] : []),
];

const Field = ({ field, value, set }) => {
  const id = `np-${field.name}`;
  const must = field.label.endsWith('*');
  const shared = { id, name: field.name, value: value ?? '', required: must, disabled: field.disabled, className: 'input', 'aria-describedby': field.hint ? `${id}-hint` : undefined, onChange: (e) => set(field.name, field.clean ? field.clean(e.target.value) : e.target.value) };
  return (
    <div className={field.wide ? 'sm:col-span-2 lg:col-span-3' : ''}>
      <label className="label" htmlFor={id}>{must ? field.label.slice(0, -1) : field.label}{must && <span className="text-rose-700" aria-hidden="true"> *</span>}</label>
      {field.options ? (
        <select {...shared}>
          <option value="">{field.empty || 'Choose…'}</option>
          {field.options.map((o) => (typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
        </select>
      ) : field.rows ? <textarea {...shared} rows={field.rows} /> : <input {...shared} type={field.type || 'text'} max={field.max} autoComplete="off" />}
      {field.hint && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-600">{field.hint}</p>}
    </div>
  );
};

/** Adds a person in three steps. Admin website: any team and role. Manager website: own teams. */
export default function EmployeeCreationModal({ onClose, onSuccess, teams = [] }) {
  const start = useRef({ jobType: 'Full-Time', teamId: teams[0]?._id || teams[0]?.id || '', role: 'employee', sendInvite: isAdmin, shiftId: '' });
  const [form, setForm] = useState(start.current);
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [lists, setLists] = useState({ offices: [], shifts: [], canChooseShift: false });
  const dialog = useRef(null);
  const body = useRef(null);

  useEffect(() => {
    dialog.current?.showModal(); // the browser keeps the keyboard inside this window
    Promise.all([
      api.get(`${base}/office-locations`).then((r) => r.data.data.locations || []).catch(() => []),
      api.get('/calendar/hours').then((r) => r.data.data).catch(() => ({})),
    ]).then(([offices, hours]) => setLists({ offices, shifts: (hours.shifts || []).filter((s) => s.isActive !== false), canChooseShift: !!hours.canEdit }));
  }, []);

  const set = (name, value) => setForm((f) => ({ ...f, [name]: value }));
  const fields = [...FIELDS, jobFields({ ...lists, teams })];
  const missing = (n) => fields[n].filter((f) => f.label.endsWith('*') && !String(form[f.name] || '').trim()).map((f) => f.label.replace(/\*$/, '').replace(', 10 digits', ''));

  const problemIn = (n) => {
    const empty = missing(n);
    if (empty.length) return `Please fill in: ${empty.join('; ')}.`;
    if (n === 1 && form.mobileNumber.length !== 10) return 'The mobile number needs 10 digits.';
    if (n === 1 && form.emergencyContactNumber.length !== 10) return 'The number of the emergency contact needs 10 digits.';
    if (n === 2 && !form.sendInvite && passwordProblem(form.password)) return `The temporary password needs at least 8 characters with a letter and a number${isAdmin ? ', or tick "Email an invitation"' : ''}.`;
    return '';
  };

  const goTo = (n) => {
    setError('');
    setStep(n);
    body.current?.scrollTo(0, 0);
  };
  const next = () => {
    const problem = problemIn(step);
    if (!problem) return goTo(step + 1);
    setError(problem);
    return body.current?.scrollTo(0, 0);
  };

  const close = async () => {
    const typed = Object.keys(form).some((k) => String(form[k] ?? '') !== String(start.current[k] ?? ''));
    if (saving || (typed && !(await askFirst('Close without adding this person? What you typed will be lost.', { yes: 'Close', no: 'Keep typing' })))) return;
    onClose();
  };

  const save = async (e) => {
    e.preventDefault();
    if (step < 2) return next(); // Enter in an earlier step goes on; only "Add person" adds
    const problem = problemIn(2);
    if (problem) {
      setError(problem);
      return body.current?.scrollTo(0, 0);
    }
    setSaving(true);
    setError('');
    try {
      const res = await api.post(isAdmin ? '/admin/users' : '/manager/team/members', { ...form, shiftId: form.shiftId || undefined, password: form.sendInvite ? undefined : form.password });
      const { user, invite } = res.data?.data || {};
      if (form.sendInvite && invite && !invite.sent) notify.error(invite.error || `${user?.name} was added, but the email could not be sent because email is not set up yet. Set SMTP_* on the server, then use "Resend invite".`);
      else notify.success(`${user?.name || form.name} was added.${form.sendInvite ? ' The invitation is on its way.' : ''}`);
      return onSuccess();
    } catch (err) {
      setError(errText(err));
      return body.current?.scrollTo(0, 0);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="np-title"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      className="m-auto max-h-[92vh] w-[min(96vw,56rem)] overflow-hidden rounded-3xl p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/50"
    >
      <form noValidate onSubmit={save} className="flex max-h-[92vh] flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-8">
          <div>
            <h2 id="np-title" className="text-xl font-bold">Add a person</h2>
            <ol className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {STEPS.map((label, n) => (
                <li key={label} aria-current={step === n ? 'step' : undefined} className={`flex items-center gap-1.5 ${step === n ? 'font-semibold text-violet-800' : 'text-slate-600'}`}>
                  {n < step ? <Check size={15} className="text-emerald-700" aria-label="Done" /> : <span>{n + 1}.</span>} {label}
                </li>
              ))}
            </ol>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"><X size={20} aria-hidden="true" /></button>
        </div>

        <div ref={body} className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          {error && <p role="alert" className="mb-5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900">{error}</p>}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {fields[step].map((f) => <Field key={f.name} field={f} value={form[f.name]} set={set} />)}
          </div>
          {step === 2 && (
            <div className="mt-6 space-y-3 rounded-2xl border border-slate-200 p-4">
              {isAdmin && (
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="checkbox" className="h-5 w-5" checked={form.sendInvite} onChange={(e) => set('sendInvite', e.target.checked)} />
                  Email an invitation so they choose their own password (recommended)
                </label>
              )}
              {!form.sendInvite && <div className="max-w-sm"><Field field={{ name: 'password', label: 'Temporary password*', hint: 'They must choose their own at the first login' }} value={form.password} set={set} /></div>}
            </div>
          )}
        </div>

        {/* The keys matter: without them one button turns into the other during a click, and "Continue" would also add the person. */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4 sm:px-8">
          <button key="cancel" type="button" className="btn-ghost" onClick={close}>Cancel</button>
          <div className="flex gap-3">
            {step > 0 && <button key="back" type="button" className="btn-ghost" onClick={() => goTo(step - 1)}><ChevronLeft size={16} aria-hidden="true" /> Back</button>}
            {step < 2
              ? <button key="continue" type="button" className="btn-primary" onClick={next}>Continue <ChevronRight size={16} aria-hidden="true" /></button>
              : <button key="add" type="submit" className="btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add person'}</button>}
          </div>
        </div>
      </form>
    </dialog>
  );
}
