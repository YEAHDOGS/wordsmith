// GET /api/v1/projects - projects with feature counts per state and how many design diagrams each has. POST - create one: { name, description?, color?, repo? }.
import { createProject } from '../../../lib/agent.js';
import { json, readJson } from '../../../lib/http.js';
import { canRead, requirePermission } from '../../../lib/permissions.js';
import { toApi } from '../../../lib/rows.js';

const CREATED = 201;
const CONFLICT = 409;

/** @param {{ env: Record<string, any>, data: Record<string, any> }} context */
export async function onRequestGet({ env, data }) {
  const userId = data.auth.user.id;
  const [projects, counts, designs] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY name').bind(userId),
    env.DB.prepare("SELECT project_id, state, COUNT(*) AS n FROM notes WHERE user_id = ? AND kind = 'feature' AND deleted_at IS NULL AND archived = 0 GROUP BY project_id, state").bind(userId),
    env.DB.prepare('SELECT project_id, COUNT(*) AS n FROM diagrams WHERE user_id = ? AND deleted_at IS NULL AND project_id IS NOT NULL GROUP BY project_id').bind(userId),
  ]);
  return json({
    projects: projects.results.filter((/** @type {any} */ row) => canRead(data.actor, row.id)).map((/** @type {any} */ row) => {
      const features = { requested: 0, in_progress: 0, complete: 0 };
      for (const count of counts.results) if (count.project_id === row.id) features[/** @type {keyof typeof features} */ (count.state)] = count.n;
      // The owner's rules for keys stay out: each key sees its own under you.key in GET /api/v1.
      const { agent_rules: _rules, ...project } = toApi(row);
      return { ...project, features, designs: designs.results.find((/** @type {any} */ count) => count.project_id === row.id)?.n ?? 0 };
    }),
  });
}

/** @param {{ request: Request, env: Record<string, any>, data: Record<string, any> }} context */
export async function onRequestPost({ request, env, data }) {
  requirePermission(data.actor, 'create');
  const result = await createProject(env, data.auth.user.id, await readJson(request));
  // The name is taken: answer with the existing project, so the agent can use it instead.
  if ('existing' in result && !canRead(data.actor, result.existing.id)) return json({ error: 'That name is taken; choose another' }, CONFLICT);
  if ('existing' in result) return json({ error: `A project named "${result.existing.name}" already exists`, project: result.existing }, CONFLICT);
  return json({ project: result.project }, CREATED);
}
