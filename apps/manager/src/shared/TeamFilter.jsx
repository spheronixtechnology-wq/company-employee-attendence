// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import api from '../lib/api';
import { useLoad } from '../ops/opsUi';

/** Lets an admin choose one team. Managers see their own teams, so for them there is nothing to choose. */
export default function TeamFilter({ id, value, onChange }) {
  const isAdmin = (api.defaults.headers?.['x-portal-role'] || '') === 'admin';
  const { data } = useLoad(isAdmin ? '/admin/teams' : null);
  if (!isAdmin) return null;
  const teams = data?.teams || (Array.isArray(data) ? data : []);
  return (
    <div>
      <label className="label" htmlFor={id}>Team</label>
      <select id={id} className="input w-48" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All teams</option>
        {teams.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
      </select>
    </div>
  );
}
