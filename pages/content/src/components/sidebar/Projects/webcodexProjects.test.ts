import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseWebCodexProjectsResult,
  resolveWebCodexListProjectsTool,
} from './webcodexProjects';

test('resolveWebCodexListProjectsTool resolves explicit, prefixed, and fallback names', () => {
  assert.equal(
    resolveWebCodexListProjectsTool([
      { name: 'browser_snapshot' },
      { name: 'webcodex.list_projects' },
      { name: 'webcodex.run_shell' },
    ]),
    'webcodex.list_projects',
  );

  assert.equal(
    resolveWebCodexListProjectsTool([
      { name: 'mcp__webcodex__list_projects' },
      { name: 'other.list_projects' },
    ]),
    'mcp__webcodex__list_projects',
  );

  assert.equal(
    resolveWebCodexListProjectsTool([{ name: 'list_projects' }]),
    'list_projects',
  );

  assert.equal(
    resolveWebCodexListProjectsTool([{ name: 'browser_click' }]),
    null,
  );
});

test('parseWebCodexProjectsResult parses MCP CallToolResult JSON content', () => {
  const result = parseWebCodexProjectsResult({
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          projects: [
            {
              id: 'foundry-client-1deca1a0',
              name: 'foundry-client',
              path: 'D:\\frameworks\\palantir\\2025\\foundry-client',
              git_branch: 'main',
              device: '此电脑',
            },
            {
              id: 'conjure',
              name: 'conjure',
              root_path: 'D:\\open\\conjure',
            },
          ],
        }),
      },
    ],
  });

  assert.equal(result.error, undefined);
  assert.equal(result.projects.length, 2);
  assert.deepEqual(result.projects[0], {
    id: 'foundry-client-1deca1a0',
    name: 'foundry-client',
    path: 'D:\\frameworks\\palantir\\2025\\foundry-client',
    branch: 'main',
    device: '此电脑',
  });
  assert.deepEqual(result.projects[1], {
    id: 'conjure',
    name: 'conjure',
    path: 'D:\\open\\conjure',
  });
});

test('parseWebCodexProjectsResult supports structuredContent, fenced JSON, and plain text fallback', () => {
  const structured = parseWebCodexProjectsResult({
    structuredContent: {
      items: [{ project_id: 'open-foundry', cwd: 'D:\\frameworks\\palantir\\open-foundry' }],
    },
  });
  assert.equal(structured.projects.length, 1);
  assert.equal(structured.projects[0].id, 'open-foundry');
  assert.equal(structured.projects[0].name, 'open-foundry');
  assert.equal(structured.projects[0].path, 'D:\\frameworks\\palantir\\open-foundry');

  const fenced = parseWebCodexProjectsResult({
    content: [
      {
        type: 'text',
        text: 'Found projects:\n```json\n[{"slug":"gemini-coding-bridge","directory":"E:\\\\winsegit\\\\gemini-coding-bridge"}]\n```',
      },
    ],
  });
  assert.equal(fenced.projects.length, 1);
  assert.equal(fenced.projects[0].id, 'gemini-coding-bridge');
  assert.equal(fenced.projects[0].path, 'E:\\winsegit\\gemini-coding-bridge');

  const plainText = parseWebCodexProjectsResult({
    content: [
      {
        type: 'text',
        text: '- conjure (D:\\open\\conjure)\n- foundry-client-1deca1a0 (D:\\frameworks\\palantir\\foundry-client)',
      },
    ],
  });
  assert.equal(plainText.projects.length, 2);
  assert.equal(plainText.projects[0].id, 'conjure');
  assert.equal(plainText.projects[0].path, 'D:\\open\\conjure');
  assert.equal(plainText.projects[1].id, 'foundry-client-1deca1a0');
});

test('parseWebCodexProjectsResult surfaces MCP isError responses cleanly', () => {
  const errResult = parseWebCodexProjectsResult({
    isError: true,
    content: [{ type: 'text', text: 'WebCodex backend unavailable' }],
  });
  assert.deepEqual(errResult.projects, []);
  assert.equal(errResult.error, 'WebCodex backend unavailable');
});
