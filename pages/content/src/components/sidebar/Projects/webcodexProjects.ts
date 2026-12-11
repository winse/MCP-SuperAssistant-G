export interface WebCodexProject {
  id: string;
  name: string;
  path?: string;
  branch?: string;
  device?: string;
  status?: string;
  lastUsed?: string;
  description?: string;
}

export interface ParsedProjectsResult {
  projects: WebCodexProject[];
  error?: string;
}

const WEBCODEX_LIST_PROJECTS_RE = /^(?:mcp__)?webcodex(?:\.|__)list_projects$/i;
const GENERIC_LIST_PROJECTS_RE = /(?:^|\.|__)list_projects$/i;

/**
 * Resolve the advertised WebCodex list_projects tool name from available MCP tools.
 * Prefers explicit `webcodex.list_projects` / `mcp__webcodex__list_projects`,
 * then falls back to an unambiguous `list_projects` tool.
 */
export function resolveWebCodexListProjectsTool(
  tools: ReadonlyArray<{ name?: string }> | undefined,
): string | null {
  if (!tools || tools.length === 0) return null;

  const names = tools
    .map(tool => tool?.name?.trim())
    .filter((name): name is string => Boolean(name));

  const explicit = names.find(name => WEBCODEX_LIST_PROJECTS_RE.test(name));
  if (explicit) return explicit;

  const exactUnqualified = names.find(name => name.toLowerCase() === 'list_projects');
  if (exactUnqualified) return exactUnqualified;

  const genericMatches = names.filter(name => GENERIC_LIST_PROJECTS_RE.test(name));
  if (genericMatches.length === 1) return genericMatches[0];

  return null;
}

/**
 * Build safe arguments for `list_projects` based on the advertised tool schema.
 * Requests `include_git_summary: true` only when the schema explicitly declares it.
 */
export function buildWebCodexListProjectsArgs(
  tool?: { schema?: string; inputSchema?: unknown } | null,
): Record<string, unknown> {
  if (!tool) return {};
  let parsedSchema: unknown = tool.inputSchema;
  if (!parsedSchema && typeof tool.schema === 'string' && tool.schema.trim()) {
    try {
      parsedSchema = JSON.parse(tool.schema);
    } catch {
      return {};
    }
  }
  if (parsedSchema && typeof parsedSchema === 'object' && !Array.isArray(parsedSchema)) {
    const props = (parsedSchema as Record<string, unknown>).properties;
    if (props && typeof props === 'object' && !Array.isArray(props) && 'include_git_summary' in props) {
      return { include_git_summary: true };
    }
  }
  return {};
}

const readString = (obj: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
};

const readNestedString = (obj: Record<string, unknown>, parentKey: string, childKeys: string[]): string | undefined => {
  const parent = obj[parentKey];
  if (parent && typeof parent === 'object' && !Array.isArray(parent)) {
    return readString(parent as Record<string, unknown>, childKeys);
  }
  return undefined;
};

const basenameFromPath = (path: string): string => {
  const cleaned = path.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cleaned;
};

const normalizeProjectRecord = (item: unknown): WebCodexProject | null => {
  if (typeof item === 'string') {
    const trimmed = item.trim();
    if (!trimmed) return null;
    return { id: trimmed, name: trimmed };
  }

  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return null;
  }

  const record = item as Record<string, unknown>;
  const path = readString(record, [
    'path',
    'root',
    'root_path',
    'rootPath',
    'local_path',
    'localPath',
    'directory',
    'dir',
    'cwd',
    'workspace_path',
    'workspacePath',
  ]);

  const rawId = readString(record, [
    'id',
    'project_id',
    'projectId',
    'agent_project_id',
    'agentProjectId',
    'slug',
    'project',
    'key',
    'alias',
  ]);

  const rawName = readString(record, [
    'name',
    'display_name',
    'displayName',
    'title',
    'label',
    'repo',
    'project_name',
    'projectName',
  ]);

  const name = rawName || (path ? basenameFromPath(path) : '') || rawId || '';
  const id = rawId || name || path || '';

  if (!id && !name) return null;

  const branch =
    readString(record, ['branch', 'git_branch', 'gitBranch', 'current_branch', 'currentBranch']) ||
    readNestedString(record, 'git', ['branch', 'current_branch', 'currentBranch']) ||
    readNestedString(record, 'vcs', ['branch']);

  const device =
    readString(record, [
      'device',
      'device_name',
      'deviceName',
      'client_id',
      'clientId',
      'runner_id',
      'runnerId',
      'host',
      'hostname',
      'machine',
      'machine_name',
      'machineName',
      'node',
      'location',
    ]) || readNestedString(record, 'device', ['name', 'label', 'hostname']);

  let status = readString(record, ['status', 'agent_status', 'agentStatus', 'state']);
  if (!status) {
    const activeSessions =
      record.active_sessions ??
      record.activeSessions ??
      record.open_sessions ??
      record.openSessions ??
      record.active_jobs ??
      record.activeJobs;
    if (typeof activeSessions === 'number' && activeSessions > 0) {
      status = `${activeSessions}`;
    } else if (Array.isArray(activeSessions) && activeSessions.length > 0) {
      status = `${activeSessions.length}`;
    }
  }

  const lastUsed = readString(record, [
    'last_used',
    'lastUsed',
    'last_used_at',
    'lastUsedAt',
    'updated_at',
    'updatedAt',
  ]);

  const description = readString(record, ['description', 'summary']);

  return {
    id,
    name: name || id,
    ...(path ? { path } : {}),
    ...(branch ? { branch } : {}),
    ...(device ? { device } : {}),
    ...(status ? { status } : {}),
    ...(lastUsed ? { lastUsed } : {}),
    ...(description ? { description } : {}),
  };
};

const extractArrayFromObject = (value: unknown, depth = 0): unknown[] | null => {
  if (depth > 5 || value == null) return null;
  if (Array.isArray(value)) return value;
  if (typeof value !== 'object') return null;

  const record = value as Record<string, unknown>;
  const containerKeys = [
    'projects',
    'items',
    'workspaces',
    'output',
    'data',
    'list',
    'results',
    'result',
    'payload',
    'response',
    'body',
    'value',
  ];
  for (const key of containerKeys) {
    if (key in record) {
      const candidate = record[key];
      if (Array.isArray(candidate)) return candidate;
      const nested = extractArrayFromObject(candidate, depth + 1);
      if (nested) return nested;
    }
  }

  return null;
};

const extractEnvelopeError = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.success === false) {
    return readString(record, ['error', 'message']) || 'Failed to load projects';
  }
  return undefined;
};

const tryParseJson = (text: string): unknown | undefined => {
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Try fenced code block ```json ... ```
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }

    // Try extracting the outermost JSON object or array
    const firstBracket = trimmed.indexOf('[');
    const firstBrace = trimmed.indexOf('{');
    const start =
      firstBracket === -1
        ? firstBrace
        : firstBrace === -1
          ? firstBracket
          : Math.min(firstBracket, firstBrace);
    if (start >= 0) {
      const end = trimmed[start] === '[' ? trimmed.lastIndexOf(']') : trimmed.lastIndexOf('}');
      if (end > start) {
        try {
          return JSON.parse(trimmed.slice(start, end + 1));
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
};

const parsePlainTextProjects = (text: string): WebCodexProject[] => {
  const projects: WebCodexProject[] = [];
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Match bullet/numbered items like:
    // "- foundry-client-1deca1a0 (D:\frameworks\palantir\...)"
    // "1. **conjure** — D:\open\conjure"
    const bulletMatch = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (!bulletMatch) continue;

    const body = bulletMatch[1].replace(/\*\*/g, '').replace(/`/g, '').trim();
    if (!body) continue;

    const parenMatch = body.match(/^([^\s(]+(?:\s+[^\s(]+)*)\s*\(([^)]+)\)(.*)$/);
    if (parenMatch) {
      const idOrName = parenMatch[1].trim();
      const inside = parenMatch[2].trim();
      const looksLikePath = /[\\/]/.test(inside) || /^[a-zA-Z]:/.test(inside);
      projects.push({
        id: idOrName,
        name: idOrName,
        ...(looksLikePath ? { path: inside } : { description: inside }),
      });
      continue;
    }

    const sepMatch = body.match(/^([^—–|]+?)\s*(?:—|–|\s-\s|\|)\s*(.+)$/);
    if (sepMatch) {
      const left = sepMatch[1].trim();
      const right = sepMatch[2].trim();
      const looksLikePath = /[\\/]/.test(right) || /^[a-zA-Z]:/.test(right);
      projects.push({
        id: left,
        name: left,
        ...(looksLikePath ? { path: right } : { description: right }),
      });
      continue;
    }

    projects.push({ id: body, name: body });
  }

  return projects;
};

const dedupeProjects = (projects: WebCodexProject[]): WebCodexProject[] => {
  const seen = new Set<string>();
  const unique: WebCodexProject[] = [];
  for (const project of projects) {
    const key = `${project.id}::${project.path || ''}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(project);
  }
  return unique;
};

const extractMcpText = (raw: unknown): string => {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return '';

  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.content)) {
    const parts = record.content
      .map(entry => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).text === 'string') {
          return (entry as Record<string, unknown>).text as string;
        }
        return '';
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join('\n');
  }

  if (typeof record.text === 'string') return record.text;
  if (typeof record.message === 'string') return record.message;
  return '';
};

/**
 * Parse a `webcodex.list_projects` MCP tool response into a normalized project list.
 */
export function parseWebCodexProjectsResult(raw: unknown): ParsedProjectsResult {
  if (raw == null) return { projects: [] };

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    if (record.isError === true) {
      const errorText = extractMcpText(record) || readString(record, ['error', 'message']) || 'Failed to load projects';
      return { projects: [], error: errorText };
    }

    // 1. Prefer structuredContent if the MCP server returned it (WebCodex returns
    //    `structuredContent: { success: true, output: { count, projects: [...] }, error: null }`)
    if (record.structuredContent !== undefined) {
      const structuredError = extractEnvelopeError(record.structuredContent);
      if (structuredError) {
        return { projects: [], error: structuredError };
      }
      const structuredArray = extractArrayFromObject(record.structuredContent);
      if (structuredArray) {
        const projects = dedupeProjects(
          structuredArray.map(normalizeProjectRecord).filter((p): p is WebCodexProject => p !== null),
        );
        return { projects };
      }
    }

    // 2. Direct object/array payload (e.g. { output: { projects: [...] } } or { projects: [...] })
    const directError = extractEnvelopeError(record);
    if (directError) {
      return { projects: [], error: directError };
    }
    const directArray = extractArrayFromObject(record);
    if (directArray) {
      const projects = dedupeProjects(
        directArray.map(normalizeProjectRecord).filter((p): p is WebCodexProject => p !== null),
      );
      return { projects };
    }
  } else if (Array.isArray(raw)) {
    const projects = dedupeProjects(
      raw.map(normalizeProjectRecord).filter((p): p is WebCodexProject => p !== null),
    );
    return { projects };
  }

  // 3. Extract text from MCP CallToolResult content[] or string
  const text = extractMcpText(raw);
  if (!text.trim()) return { projects: [] };

  if (/^Error:\s*/i.test(text.trim())) {
    return { projects: [], error: text.trim().replace(/^Error:\s*/i, '') };
  }

  const parsedJson = tryParseJson(text);
  if (parsedJson !== undefined) {
    const jsonError = extractEnvelopeError(parsedJson);
    if (jsonError) {
      return { projects: [], error: jsonError };
    }
    const jsonArray = extractArrayFromObject(parsedJson);
    if (jsonArray) {
      const projects = dedupeProjects(
        jsonArray.map(normalizeProjectRecord).filter((p): p is WebCodexProject => p !== null),
      );
      return { projects };
    }
    const single = normalizeProjectRecord(parsedJson);
    if (single) return { projects: [single] };
  }

  // 4. Plain-text / Markdown list fallback
  const fallbackProjects = dedupeProjects(parsePlainTextProjects(text));
  return { projects: fallbackProjects };
}
