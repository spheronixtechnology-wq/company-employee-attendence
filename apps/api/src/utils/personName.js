/**
 * A person's name. `name` is the full name and is what every screen, report and message shows.
 * People added with separate boxes also keep firstName, middleName and lastName.
 */
const clean = (v) => String(v || '').trim().replace(/\s+/g, ' ');
const same = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** 'Asha', 'K', 'Verma' -> 'Asha K Verma'. A last name already typed in the first box is not added twice. */
const joinName = (first, middle, last) => {
  const f = clean(first), m = clean(middle), l = clean(last);
  if (l && f.includes(' ') && same(f.split(' ').pop(), l)) return f;
  return [f, m, l].filter(Boolean).join(' ');
};

/** The name fields to save for a person added with separate boxes. */
const nameFields = ({ name, middleName, lastName }) => {
  const full = joinName(name, middleName, lastName);
  const separate = Boolean(clean(middleName) || clean(lastName));
  return { name: full, firstName: separate ? clean(name) : null, middleName: clean(middleName) || null, lastName: clean(lastName) || null };
};

/** Someone typed a new full name: the separate parts follow it, for people who have them. */
const renameFields = (user, fullName) => {
  const full = clean(fullName);
  if (!user.firstName && !user.lastName && !user.middleName) return { name: full };
  const words = full.split(' ');
  const last = words.length > 1 ? words.pop() : null;
  const middle = user.middleName && words.length > 1 && same(words[words.length - 1], user.middleName) ? words.pop() : null;
  return { name: full, firstName: words.join(' '), middleName: middle, lastName: last };
};

/** People saved before `name` held the full name: 'Asha' with the last name 'Verma' beside it. */
const needsFullName = (user) => !user.firstName && Boolean(clean(user.lastName) || clean(user.middleName)) && joinName(user.name, user.middleName, user.lastName) !== clean(user.name);

module.exports = { joinName, nameFields, renameFields, needsFullName };
