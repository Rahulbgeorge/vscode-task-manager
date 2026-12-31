import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import type { DiscoveredRepo, Project, Task } from '../src/types';
import {
  materializeResponseAttachments,
  saveAttachmentsToInbox,
} from '../src/utils/attachmentUtils';
import {
  buildAgentQuestion,
  buildFcmNotificationPayload,
  buildLocalReply,
  computePollIntervalMs,
  decodeFirestoreFields,
  encodeFirestoreFields,
  normalizeQuestionOptions,
  sanitizeHostDeviceForSync,
  sanitizeTaskForSync,
  sanitizeWorkspaceGroupForSync,
} from '../src/utils/replyUtils';

test('buildAgentQuestion normalizes options and taskCode', () => {
  const q = buildAgentQuestion({
    taskCode: 'air01',
    prompt: 'Which auth mode should we use?',
    type: 'single_choice',
    options: ['Google Sign-In', { id: 'opt_custom', label: 'Email Link', description: 'Magic link login' }],
    source: 'mcp',
  });

  assert.equal(q.taskCode, 'AIR01');
  assert.equal(q.status, 'pending');
  assert.equal(q.options?.length, 2);
  assert.equal(q.options?.[0].id, 'opt_1');
  assert.equal(q.options?.[1].id, 'opt_custom');
  assert.equal(q.options?.[1].description, 'Magic link login');
});

test('normalizeQuestionOptions drops blank entries', () => {
  assert.equal(normalizeQuestionOptions(['   ', '']), undefined);
  assert.equal(normalizeQuestionOptions(['Option A', '  '])?.length, 1);
});

test('Firestore encode/decode round-trip preserves nested types', () => {
  const input = {
    code: 'AIR01',
    progressPercent: 45,
    waitingForReply: true,
    ratio: 0.75,
    tags: ['fcm', 'pwa'],
    nested: { approved: false, count: 2 },
    empty: null,
  };
  const encoded = encodeFirestoreFields(input);
  const decoded = decodeFirestoreFields<typeof input>(encoded);
  assert.deepEqual(decoded, input);
});

test('sanitizeTaskForSync strips absolute repo paths and clamps progress', () => {
  const task: Task = {
    id: 't1',
    code: 'AIR01',
    title: 'AI reply support',
    description: 'Detailed description',
    priority: 'P2',
    checked: false,
    stage: 'in_progress',
    repos: [
      {
        repoId: 'r1',
        name: 'ai-task-manager',
        localPath: '/Users/secret/path/ai-task-manager',
        baseBranch: 'development',
        remoteName: 'origin',
      },
    ],
    workspacePath: '/Users/secret/workspace',
    workspaceFile: '/Users/secret/workspace/AIR01.code-workspace',
    branchName: 'task/AIR01',
    attachments: [],
    prUrls: [],
    progressPercent: 140,
    statusSummary: 'Working',
    blockers: [],
    archived: false,
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
  };

  const synced = sanitizeTaskForSync(task, {
    waitingForReply: true,
    openQuestionCount: 1,
    taskContent: '# AIR01\nUse ask_user via Firebase',
    taskUpdatedAt: '2026-12-29T00:30:00.000Z',
    planContent: '# Plan\n- [ ] Step 1',
    planUpdatedAt: '2026-12-29T01:00:00.000Z',
    planExecution: {
      status: 'approved',
      feedback: 'Looks good, proceed',
      updatedAt: '2026-12-29T01:05:00.000Z',
      source: 'phone',
    },
  });
  assert.equal(synced.progressPercent, 100);
  assert.deepEqual(synced.repoNames, ['ai-task-manager']);
  assert.equal(synced.waitingForReply, true);
  assert.equal(synced.openQuestionCount, 1);
  assert.equal(synced.taskContent, '# AIR01\nUse ask_user via Firebase');
  assert.equal(synced.taskUpdatedAt, '2026-12-29T00:30:00.000Z');
  assert.equal(synced.planContent, '# Plan\n- [ ] Step 1');
  assert.equal(synced.planUpdatedAt, '2026-12-29T01:00:00.000Z');
  assert.equal(synced.planExecution?.status, 'approved');
  assert.equal(JSON.stringify(synced).includes('/Users/secret'), false);
});

test('saveAttachmentsToInbox writes images and strips dataUrl in materialized reply', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-att-'));
  try {
    // 1x1 transparent PNG
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const saved = saveAttachmentsToInbox(tmpDir, [
      { id: 'img_1', name: 'Bug Screenshot.png', mimeType: 'image/png', dataUrl: tinyPngDataUrl },
    ]);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].localPath && fs.existsSync(saved[0].localPath));
    assert.equal(saved[0].dataUrl, undefined);

    const materialized = materializeResponseAttachments(tmpDir, {
      text: 'See attached',
      answeredByDeviceId: 'dev_1',
      source: 'phone',
      answeredAt: '2026-12-30T00:00:00.000Z',
      attachments: [
        { id: 'img_2', name: 'ref.png', mimeType: 'image/png', dataUrl: tinyPngDataUrl },
      ],
    });
    assert.equal(materialized?.attachmentPaths?.length, 1);
    assert.ok(materialized?.attachmentPaths?.[0] && fs.existsSync(materialized.attachmentPaths[0]));
    assert.equal(materialized?.attachments?.[0].dataUrl, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildFcmNotificationPayload creates deep link and tag', () => {
  const payload = buildFcmNotificationPayload({
    token: 'tok_123',
    title: 'AIR01 needs input',
    body: 'Approve migration?',
    taskCode: 'AIR01',
    questionId: 'q_1',
    type: 'question',
    priority: 'high',
    pwaUrl: 'https://demo.web.app/',
  }) as { message: { data: Record<string, string>; webpush: { notification: { tag: string }; fcm_options: { link: string } } } };

  assert.equal(payload.message.data.deepLink, '/?task=AIR01&q=q_1');
  assert.equal(payload.message.webpush.notification.tag, 'AIR01:q_1');
  assert.equal(payload.message.webpush.fcm_options.link, 'https://demo.web.app/?task=AIR01&q=q_1');
});

test('computePollIntervalMs backs off safely for free tier', () => {
  assert.equal(computePollIntervalMs(10_000), 3000);
  assert.equal(computePollIntervalMs(5 * 60_000), 5000);
  assert.equal(computePollIntervalMs(30 * 60_000), 10000);
});

test('buildLocalReply marks source as local', () => {
  const reply = buildLocalReply({ text: 'Yes, proceed', approved: true });
  assert.equal(reply.source, 'local');
  assert.equal(reply.answeredByDeviceId, 'local-system');
  assert.equal(reply.approved, true);
  assert.equal(reply.text, 'Yes, proceed');
});

test('sanitizeWorkspaceGroupForSync maps discovered repos, overrides, and missing repos', () => {
  const group: Project = {
    id: 'wg-1',
    name: 'Fullstack App',
    description: 'Frontend and backend services',
    repoIds: ['r-fe', 'r-be', '/Users/dev/legacy-lib'],
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T01:00:00.000Z',
  };
  const discovered: DiscoveredRepo[] = [
    {
      id: 'r-fe',
      name: 'web-frontend',
      localPath: '/Users/dev/web-frontend',
      rootSpace: '/Users/dev',
      relativeGroup: '',
      baseBranch: 'main',
      remoteName: 'origin',
      isWorktree: false,
      lastScannedAt: '2026-12-30T00:00:00.000Z',
    },
    {
      id: 'r-be',
      name: 'api-backend',
      localPath: '/Users/dev/api-backend',
      rootSpace: '/Users/dev',
      relativeGroup: '',
      baseBranch: 'development',
      remoteName: 'origin',
      isWorktree: false,
      lastScannedAt: '2026-12-30T00:00:00.000Z',
    },
  ];

  const synced = sanitizeWorkspaceGroupForSync(group, discovered, { 'r-fe': 'release' });
  assert.equal(synced.id, 'wg-1');
  assert.equal(synced.name, 'Fullstack App');
  assert.equal(synced.description, 'Frontend and backend services');
  assert.deepEqual(synced.repoNames, ['web-frontend', 'api-backend', 'legacy-lib']);
  assert.equal(synced.repos.length, 3);
  assert.equal(synced.repos[0].baseBranch, 'release');
  assert.equal(synced.repos[1].baseBranch, 'development');
  assert.equal(synced.repos[2].name, 'legacy-lib');
  assert.equal(synced.repos[2].localPath, undefined);
});

test('sanitizeTaskForSync includes projectId and workspaceGroupName when provided', () => {
  const task: Task = {
    id: 't2',
    code: 'WOR02',
    title: 'Workspace groups',
    description: 'Group repos together',
    priority: 'P2',
    checked: false,
    stage: 'in_progress',
    projectId: 'wg-1',
    repos: [
      { repoId: 'r-fe', name: 'web-frontend', localPath: '/p/fe', baseBranch: 'main', remoteName: 'origin' },
      { repoId: 'r-be', name: 'api-backend', localPath: '/p/be', baseBranch: 'development', remoteName: 'origin' },
    ],
    workspacePath: '/w/WOR02',
    workspaceFile: '/w/WOR02/WOR02.code-workspace',
    branchName: 'task/WOR02',
    attachments: [],
    prUrls: [],
    progressPercent: 50,
    statusSummary: 'Working',
    blockers: [],
    archived: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  };

  const synced = sanitizeTaskForSync(task, { workspaceGroupName: 'Fullstack App' });
  assert.equal(synced.projectId, 'wg-1');
  assert.equal(synced.workspaceGroupName, 'Fullstack App');
  assert.deepEqual(synced.repoNames, ['web-frontend', 'api-backend']);
});

test('sanitizeHostDeviceForSync strips local paths and includes branch overrides & workspaces', () => {
  const repos: DiscoveredRepo[] = [
    {
      id: 'r-1',
      name: 'ai-task-manager',
      localPath: '/Users/secret/ai-task-manager',
      rootSpace: '/Users/secret',
      relativeGroup: 'tools',
      baseBranch: 'main',
      remoteName: 'origin',
      isWorktree: false,
      lastScannedAt: '2026-12-31T00:00:00.000Z',
    },
  ];
  const projects: Project[] = [
    {
      id: 'p-1',
      name: 'Core Tools',
      description: 'Internal dev tools',
      repoIds: ['r-1'],
      createdAt: '2026-12-31T00:00:00.000Z',
      updatedAt: '2026-12-31T00:00:00.000Z',
    },
  ];

  const host = sanitizeHostDeviceForSync({
    hostId: 'macbook-abc12345',
    name: 'MacBook Pro',
    hostname: 'macbook.local',
    platform: 'darwin',
    repos,
    projects,
    branchOverrides: { 'r-1': 'development' },
  });

  assert.equal(host.hostId, 'macbook-abc12345');
  assert.equal(host.name, 'MacBook Pro');
  assert.equal(host.platform, 'darwin');
  assert.equal(host.repos.length, 1);
  assert.equal(host.repos[0].baseBranch, 'development');
  assert.equal(host.repos[0].relativeGroup, 'tools');
  assert.equal(host.workspaces.length, 1);
  assert.deepEqual(host.workspaces[0].repoNames, ['ai-task-manager']);
  assert.equal(JSON.stringify(host).includes('/Users/secret'), false);
});

test('sanitizeTaskForSync mirrors isDraft and host device info', () => {
  const draft: Task = {
    id: 't3',
    code: 'DRF01',
    title: 'Draft from mobile',
    description: 'Create later',
    priority: 'P1',
    checked: false,
    stage: 'created',
    repos: [],
    workspacePath: '/w/DRF01',
    workspaceFile: '/w/DRF01/DRF01.code-workspace',
    branchName: 'task/DRF01',
    attachments: [],
    prUrls: [],
    progressPercent: 0,
    statusSummary: 'Draft saved',
    blockers: [],
    isDraft: true,
    archived: false,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  };

  const synced = sanitizeTaskForSync(draft, {
    hostDeviceId: 'macbook-abc12345',
    hostDeviceName: 'MacBook Pro',
  });
  assert.equal(synced.isDraft, true);
  assert.equal(synced.hostDeviceId, 'macbook-abc12345');
  assert.equal(synced.hostDeviceName, 'MacBook Pro');
});
