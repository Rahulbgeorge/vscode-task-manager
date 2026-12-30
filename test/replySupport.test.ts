import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task } from '../src/types';
import {
  buildAgentQuestion,
  buildFcmNotificationPayload,
  buildLocalReply,
  computePollIntervalMs,
  decodeFirestoreFields,
  encodeFirestoreFields,
  normalizeQuestionOptions,
  sanitizeTaskForSync,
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
    planContent: '# Plan\n- [ ] Step 1',
    planUpdatedAt: '2026-12-29T01:00:00.000Z',
  });
  assert.equal(synced.progressPercent, 100);
  assert.deepEqual(synced.repoNames, ['ai-task-manager']);
  assert.equal(synced.waitingForReply, true);
  assert.equal(synced.openQuestionCount, 1);
  assert.equal(synced.planContent, '# Plan\n- [ ] Step 1');
  assert.equal(synced.planUpdatedAt, '2026-12-29T01:00:00.000Z');
  assert.equal(JSON.stringify(synced).includes('/Users/secret'), false);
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
