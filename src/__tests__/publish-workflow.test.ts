import { readFile } from 'node:fs/promises';
import { compileFunction } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

interface Step {
  uses: string;
  with?: Record<string, string>;
  id?: string;
}
const workflow = parse(await readFile('.github/workflows/pr-publish-test-image.yml', 'utf8'));
const { authorize: gate, 'publish-test-image': publisher, reply } = workflow.jobs;
const sha = '12345abc67890123456789012345678901234567';
const approvedImage = 'seriouslag/actual-auto-sync:pr-42-12345abc';
const command = `/publish-test-image ${sha}`;

function fixture(role = 'maintain', permission = 'write') {
  const context = {
    repo: { owner: 'owner', repo: 'project' },
    issue: { number: 42 },
    payload: { comment: { user: { id: 89, login: 'reviewer' }, body: command } },
    serverUrl: 'https://github.example',
    runId: 34,
  };
  const pr = { state: 'open', head: { sha, repo: { full_name: 'contributor/fork' } } };
  const getCollaboratorPermissionLevel = vi.fn().mockResolvedValue({
    data: { permission, role_name: role, user: { id: 89, login: 'reviewer' } },
  });
  const get = vi.fn().mockResolvedValue({ data: pr });
  const createComment = vi.fn().mockResolvedValue({});
  const github = {
    rest: { repos: { getCollaboratorPermissionLevel }, pulls: { get }, issues: { createComment } },
  };
  const outputs: Record<string, string> = {};
  const core = {
    setOutput: (key: string, value: string) => {
      outputs[key] = value;
    },
  };

  // Run the same async body that actions/github-script runs, using local API fixtures.
  const runScript = async (job: { steps: Step[] }, env = {}) => {
    const step = job.steps.find(({ uses }) => uses.startsWith('actions/github-script@'))!;
    const run = compileFunction(`return (async () => {${step.with!.script}})()`, [
      'github',
      'context',
      'core',
      'process',
    ]);
    await run(github, context, core, { env });
  };
  return { context, pr, get, getCollaboratorPermissionLevel, createComment, outputs, runScript };
}

describe('PR image publishing authorization', () => {
  it.each([
    ['maintain', 'write'],
    ['admin', 'admin'],
  ])('approves the current %s role', async (role, permission) => {
    const api = fixture(role, permission);
    await api.runScript(gate);
    expect(api.getCollaboratorPermissionLevel).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'project',
      username: 'reviewer',
    });
    expect(api.get).toHaveBeenCalledWith({ owner: 'owner', repo: 'project', pull_number: 42 });
    expect(api.outputs).toEqual({
      decision: 'approved',
      sha,
      head_repository: 'contributor/fork',
      image_name: approvedImage,
    });
  });

  it.each([
    ['read', 'read'],
    ['triage', 'read'],
    ['write', 'write'],
    ['custom', 'admin'],
  ])(
    'denies the %s role even when the comment author is a collaborator',
    async (role, permission) => {
      const api = fixture(role, permission);
      Object.assign(api.context.payload.comment, { author_association: 'COLLABORATOR' });
      await api.runScript(gate);
      expect(api.outputs).toEqual({ decision: 'denied' });
    },
  );

  it.each([
    'Thanks!',
    '/publish-test-image',
    '/publish-test-image 12345abc',
    `${command}\n`,
    `${command} extra`,
    `${command};`,
    `${command}\``,
    `${command} \${{ github.sha }}`,
  ])('rejects input outside the complete command: %j', async (body) => {
    const api = fixture();
    api.context.payload.comment.body = body;
    await api.runScript(gate);
    expect(api.outputs).toEqual({ decision: 'invalid' });
    expect(api.getCollaboratorPermissionLevel).not.toHaveBeenCalled();
  });

  it('denies a reassigned login when the account ID differs from the commenter', async () => {
    const api = fixture();
    api.context.payload.comment.user.id = 14;
    await api.runScript(gate);
    expect(api.outputs).toEqual({ decision: 'denied' });
  });

  it('rejects stale and closed PR approvals', async () => {
    const api = fixture();
    api.pr.head.sha = 'b'.repeat(40);
    await api.runScript(gate);
    expect(api.outputs).toEqual({ decision: 'stale' });
    api.pr.state = 'closed';
    await api.runScript(gate);
    expect(api.outputs).toEqual({ decision: 'unavailable' });
  });

  it.each(['get', 'getCollaboratorPermissionLevel'] as const)(
    'fails closed when %s fails',
    async (method) => {
      const api = fixture();
      api[method].mockRejectedValueOnce(new Error('unavailable'));
      await expect(api.runScript(gate)).rejects.toThrow('unavailable');
      expect(api.outputs).toEqual({});
    },
  );
});

describe('PR image publishing workflow', () => {
  it('limits cancellation to authorized publish jobs', () => {
    expect(workflow.concurrency).toBeUndefined();
    expect(gate.concurrency).toBeUndefined();
    expect(reply.concurrency).toBeUndefined();
    expect(gate.if).toContain("startsWith(github.event.comment.body, '/publish-test-image')");
    expect(gate.if).toContain('github.event.issue.pull_request');
    expect(gate.if).toContain("github.event.comment.user.type != 'Bot'");
    expect(gate.steps).toHaveLength(1);
    expect(gate.outputs.decision).toBe(`\${{ steps.${gate.steps[0].id}.outputs.decision }}`);
    expect(gate.steps[0].with.script).not.toContain('${{');
    expect(publisher.needs).toBe('authorize');
    expect(publisher.if.trim().split(/\s*&&\s*/u)).toEqual([
      "needs.authorize.outputs.decision == 'approved'",
      'needs.authorize.outputs.sha',
      'needs.authorize.outputs.head_repository',
      'needs.authorize.outputs.image_name',
    ]);
    expect(publisher.concurrency).toEqual({
      group:
        "${{ github.workflow }}-${{ needs.authorize.outputs.sha && format('pr-{0}', github.event.issue.number) || format('skipped-{0}', github.run_id) }}",
      'cancel-in-progress': true,
    });
    expect(gate.permissions).toEqual({ 'pull-requests': 'read' });
    expect(publisher.permissions).toEqual({ contents: 'read' });
    expect(reply.permissions).toEqual({ 'pull-requests': 'write' });
    expect(reply.needs).toEqual(['authorize', 'publish-test-image']);
    expect(reply.if).toBe("${{ !cancelled() && needs.authorize.result != 'skipped' }}");
    expect(reply.steps).toHaveLength(1);
    expect(reply.steps[0].env).toEqual({
      DECISION: '${{ needs.authorize.outputs.decision }}',
      PUBLISH_RESULT: '${{ needs.publish-test-image.result }}',
      IMAGE_NAME: '${{ needs.authorize.outputs.image_name }}',
    });
  });

  it('checks out and tags the approved fork revision when the head moves after approval', async () => {
    const api = fixture();
    await api.runScript(gate);
    api.pr.head.sha = 'b'.repeat(40);
    const approved = (value: string) =>
      value.replaceAll(/\$\{\{ needs\.authorize\.outputs\.(?<key>\w+) \}\}/gu, (_, key: string) => {
        expect(gate.outputs[key]).toBe(`\${{ steps.${gate.steps[0].id}.outputs.${key} }}`);
        return api.outputs[key];
      });
    const checkout = publisher.steps.find((step: Step) =>
      step.uses.startsWith('actions/checkout@'),
    );
    expect(approved(checkout.with.repository)).toBe('contributor/fork');
    expect(approved(checkout.with.ref)).toBe(sha);
    expect(checkout.with['persist-credentials']).toBe(false);
    const builds = publisher.steps.filter((step: Step) =>
      step.uses.startsWith('docker/build-push-action@'),
    );
    expect(
      builds.map((step: Step) => [
        step.with!.file ?? 'Dockerfile',
        step.with!.context,
        approved(step.with!.tags),
      ]),
    ).toEqual([
      ['Dockerfile', '.', approvedImage],
      ['Dockerfile.alpine', '.', `${approvedImage}-alpine`],
    ]);
  });

  it.each([
    ['invalid', 'skipped', '40-character'],
    ['unavailable', 'skipped', 'open pull request'],
    ['denied', 'skipped', 'maintain'],
    ['stale', 'skipped', 'head'],
    ['approved', 'success', `${approvedImage}-alpine`],
    ['approved', 'failure', '/actions/runs/34'],
    ['', 'skipped', 'verify'],
  ])('replies for a %s decision and %s build', async (decision, result, expected) => {
    const api = fixture();
    await api.runScript(reply, {
      DECISION: decision,
      PUBLISH_RESULT: result,
      IMAGE_NAME: approvedImage,
    });
    expect(api.createComment).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'project',
      issue_number: 42,
      body: expect.stringContaining(expected),
    });
  });
});
