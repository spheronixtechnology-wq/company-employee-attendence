// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * Messages and yes/no questions, instead of the browser's own pop-ups.
 *
 *   notify.success('Team saved');
 *   notify.error('Could not save the team');
 *   if (!(await askFirst('Delete this location?', { yes: 'Delete' }))) return;
 *
 * <Notifications /> is placed once, in App.jsx.
 */
let show = () => {};
let ask = async () => false;
let nextId = 0;

export const notify = {
  success: (text) => show('success', text),
  error: (text) => show('error', text),
  info: (text) => show('info', text),
};
export const askFirst = (question, options = {}) => ask(question, options);

const LOOK = {
  success: { Icon: CheckCircle2, cls: 'border-emerald-300 bg-emerald-50 text-emerald-900', ms: 5000 },
  info: { Icon: Info, cls: 'border-sky-300 bg-sky-50 text-sky-900', ms: 6000 },
  error: { Icon: AlertTriangle, cls: 'border-rose-300 bg-rose-50 text-rose-900', ms: 10000 }, // more to read, and more important
};

const Toast = ({ kind, text, onClose }) => {
  const { Icon, cls, ms } = LOOK[kind];
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(onClose, ms);
    return () => clearTimeout(timer);
  }, [held, ms, onClose]);
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${cls}`}
    >
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p className="flex-1 whitespace-pre-line break-words">{text}</p>
      <button type="button" onClick={onClose} aria-label="Close message" className="shrink-0 rounded p-1 hover:bg-black/5">
        <X size={16} />
      </button>
    </div>
  );
};

const Question = ({ question, yes = 'Yes', no = 'Cancel', danger = true, onAnswer }) => {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current?.showModal(); // the browser keeps the keyboard inside, and Escape cancels
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="ask-first-question"
      onCancel={(e) => {
        e.preventDefault();
        onAnswer(false);
      }}
      className="w-[min(92vw,26rem)] rounded-2xl p-6 text-slate-900 shadow-2xl backdrop:bg-slate-900/50"
    >
      <p id="ask-first-question" className="whitespace-pre-line text-base font-medium">{question}</p>
      <div className="mt-6 flex justify-end gap-3">
        <button type="button" autoFocus className="btn-ghost" onClick={() => onAnswer(false)}>{no}</button>
        <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} onClick={() => onAnswer(true)}>{yes}</button>
      </div>
    </dialog>
  );
};

export default function Notifications() {
  const [toasts, setToasts] = useState([]);
  const [question, setQuestion] = useState(null);

  useEffect(() => {
    show = (kind, text) => {
      nextId += 1;
      const toast = { id: nextId, kind, text: String(text) };
      // The same message twice in a row is one message; more than four at once can't be read.
      setToasts((all) => [...all.filter((t) => t.text !== toast.text), toast].slice(-4));
    };
    ask = (text, options) =>
      new Promise((resolve) => {
        nextId += 1;
        setQuestion((open) => {
          open?.resolve(false);
          return { id: nextId, question: text, ...options, resolve };
        });
      });
    return () => {
      show = () => {};
      ask = async () => false;
    };
  }, []);

  return (
    <>
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[200] mx-auto flex max-w-md flex-col gap-2 sm:left-auto sm:right-4 sm:mx-0 sm:w-96">
        {toasts.map((t) => (
          <Toast key={t.id} kind={t.kind} text={t.text} onClose={() => setToasts((all) => all.filter((x) => x.id !== t.id))} />
        ))}
      </div>
      {question && (
        <Question
          key={question.id}
          {...question}
          onAnswer={(answer) => {
            question.resolve(answer);
            setQuestion(null);
          }}
        />
      )}
    </>
  );
}
