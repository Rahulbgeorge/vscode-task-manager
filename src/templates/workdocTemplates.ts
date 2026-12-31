import type { Task, WorkspaceStatusFile } from '../types';
import { PRIORITY_LABELS, buildStatusFromTask } from '../utils/taskUtils';

export function buildTaskMarkdown(task: Task): string {
  const repoLines = task.repos.length === 0
    ? ['- _None attached (standalone task)_']
    : task.repos.map(
        (r) => `- \`${task.code}_${r.name}/\` — base branch: \`${r.baseBranch}\` (task branch: \`${task.branchName}\`, source: \`${r.localPath}\`)`
      );

  const taskRepoMap = new Map(task.repos.map((r) => [r.repoId, r]));
  const attachmentLines = task.attachments.length === 0
    ? ['- _None attached_']
    : task.attachments.map((att) => {
        if (att.kind === 'project') {
          return `- **Project**: ${att.label}`;
        }
        if (att.repoId && taskRepoMap.has(att.repoId)) {
          const repo = taskRepoMap.get(att.repoId)!;
          const worktreeRel = att.relativePath
            ? `../${task.code}_${repo.name}/${att.relativePath}`
            : `../${task.code}_${repo.name}`;
          return `- **${att.kind}** (\`@${att.label}\`): \`${worktreeRel}\``;
        }
        return `- **${att.kind}** (\`@${att.label}\`): \`${att.absolutePath}\``;
      });

  return `# ${task.code}: ${task.title}

| Field | Value |
| :--- | :--- |
| **Task Code** | \`${task.code}\` |
| **Priority** | ${PRIORITY_LABELS[task.priority]} |
| **Branch** | \`${task.branchName}\` |
| **Workspace** | \`${task.workspacePath}\` |
| **Created** | ${task.createdAt} |

## Description
${task.description.trim() || task.title}

## Workspace Repositories
${repoLines.join('\n')}

## Attached Context (\`@\` mentions)
${attachmentLines.join('\n')}

## Asking the User (\`ask_user\` / \`ask_question\` via Firebase)
When you need clarification, confirmation, or approval from the user, use **Firebase (FCM + Firestore)** so your question reaches the user's Android/Web UI immediately and waits for their reply:
- **Preferred (MCP)**: Call \`ask_user\` with \`taskCode: "${task.code}"\`, \`prompt\`, optional \`type\` (\`text | single_choice | multi_choice | approval\`), and \`options\`. It pushes an FCM notification and waits indefinitely until answered from the Web UI/phone or locally via \`workdoc/inbox/<questionId>.reply.json\`.
- **Plan Execution Approval**: After writing \`workdoc/PLAN.md\`, call \`ask_user\` with \`taskCode: "${task.code}"\`, \`type: "approval"\`, and a concise summary prompt asking to confirm execution (or inspect \`workdoc/inbox/plan_execution.json\` when the user clicks **Execute Plan** in the Web UI).
- **Screenshots / Image References**: Users can drag-and-drop screenshots in the Web UI. Saved image paths appear in \`response.attachmentPaths\` and in \`workdoc/inbox/attachments/\` (and are linked inside \`workdoc/inbox/notes.md\`).
- **Non-blocking updates (MCP)**: Call \`notify_user\` for milestone/blocker alerts or \`sync_task_status\` to update \`workdoc/status.json\` and mirror to Firestore.
- **Check incoming notes**: Call \`list_task_notes\` (or read \`workdoc/inbox/notes.md\`) for ad-hoc instructions sent from the Web UI/phone.
- **CLI fallback (without MCP)**: Run \`node <extension>/dist/cli-ask.js --task ${task.code} --prompt "..."\`.

## Documentation & Status
- Read \`workdoc/AGENT_PROMPT.md\` before making changes.
- Write implementation plans in \`workdoc/PLAN.md\`.
- Log completed steps in \`workdoc/PROGRESS.md\`.
- Keep \`workdoc/status.json\` updated at every milestone so the Task Manager reflects live progress.
`;
}

export function buildAgentPromptMarkdown(task: Task): string {
  const initialStatus = buildStatusFromTask(task, 'task-manager');
  return `# Task Manager Sync Instructions (${task.code})

You are working inside the dedicated workspace for task **${task.code} — ${task.title}**.
The main **AI Task Manager** extension (Antigravity IDE / VS Code / Cursor) watches \`workdoc/status.json\` in real time.

## Required Workflow
1. **Read context first**: Open \`workdoc/TASK.md\` for the full task description, repositories, and attached \`@\` context paths.
2. **Plan before coding**: Write your implementation plan in \`workdoc/PLAN.md\`.
3. **Update status when starting**: Set \`stage\` to \`"in_progress"\` in \`workdoc/status.json\`.
4. **Log progress**: Append completed milestones, modified files, and test results to \`workdoc/PROGRESS.md\`.
5. **Update status at every milestone**: Keep \`workdoc/status.json\` valid JSON at all times.
6. **When blocked**: Set \`stage\` to \`"blocked"\` and explain why in the \`blockers\` array.
7. **When finishing coding & raising a PR**:
   - Coding complete (ready for PR or manual completion) -> \`stage: "under_completion"\`, \`under_completion: true\`, \`is_completed: false\`
   - **Whenever raising a pull request** (either via UI or **when manually asked by the user**):
     1. Take a fresh pull from the repo base branch (e.g. \`development\`) and merge it into \`${task.branchName}\`.
     2. Check for and resolve any merge conflicts, then verify tests/build.
     3. Push \`${task.branchName}\` to remote.
     4. Raise the pull request.
     5. **Always update \`workdoc/status.json\`**: set \`stage: "pr_created"\`, \`is_pr_created: true\`, \`is_completed: false\`, and add the PR link(s) to \`prUrls\`.
   - User marks task completed (from either \`under_completion\` or \`pr_created\`) -> \`stage: "completed"\`, \`is_completed: true\`
   - Deployed to production -> \`stage: "in_production"\`, \`in_production: true\`, \`is_completed: true\`, \`is_pr_created: true\`

## \`workdoc/status.json\` Schema
Allowed values for \`stage\`:
\`"created" | "in_progress" | "under_completion" | "completed" | "pr_created" | "in_production" | "blocked"\`

Current template:
\`\`\`json
${JSON.stringify(initialStatus, null, 2)}
\`\`\`

## Asking the User (Phone Reply Support via FCM + Firestore)
When you need clarification, confirmation, or approval from the user:
- **Preferred (MCP)**: Call \`ask_user\` with \`taskCode: "${task.code}"\`, \`prompt\`, optional \`type\` (\`text | single_choice | multi_choice | approval\`), and \`options\`. It immediately pushes an FCM notification to the user's Android phone and **waits indefinitely** until answered from the phone or locally via \`workdoc/inbox/<questionId>.reply.json\`.
- **Plan Execution Approval**: After writing \`workdoc/PLAN.md\`, call \`ask_user\` with \`type: "approval"\` so the user can approve or send feedback via the **Execute Plan** controls in the Web UI/phone. Decisions are also saved to \`workdoc/inbox/plan_execution.json\`.
- **Image / Screenshot Attachments**: Screenshots attached in the Web UI are saved locally under \`workdoc/inbox/attachments/\` and referenced in \`response.attachmentPaths\` and \`workdoc/inbox/notes.md\`.
- **Non-blocking updates (MCP)**: Call \`notify_user\` for milestone/blocker alerts or \`sync_task_status\` to update \`workdoc/status.json\` and mirror to Firestore.
- **Check incoming notes**: Call \`list_task_notes\` (or read \`workdoc/inbox/notes.md\`) for ad-hoc instructions sent from the phone.
- **Without MCP (CLI fallback)**: Run \`node <extension>/dist/cli-ask.js --task ${task.code} --prompt "..."\`.

## Quick Start Check
Before editing repository code:
- Confirm you are working inside \`${task.code}_<repo_name>/\` on branch \`${task.branchName}\`.
- Do not modify files outside this workspace unless explicitly instructed.
`;
}

export function buildPlanMarkdown(task: Task): string {
  return `# Implementation Plan — ${task.code}

**Task**: ${task.title}

## Objectives
- [ ] Review \`workdoc/TASK.md\` and attached context files
- [ ] Break down changes across workspace repos: ${task.repos.length > 0 ? task.repos.map((r) => `\`${task.code}_${r.name}\``).join(', ') : '_None attached (standalone task)_'}

## Steps
1. _Add detailed plan steps here._

## Verification Plan
- _Tests, build checks, and manual verification steps._
`;
}

export function buildProgressMarkdown(task: Task): string {
  return `# Progress Log — ${task.code}

## ${new Date().toISOString().slice(0, 10)}
- Workspace created with repos: ${task.repos.length > 0 ? task.repos.map((r) => `\`${task.code}_${r.name}\` (${r.baseBranch})`).join(', ') : '_None attached (standalone task)_'}
- Initial branch: \`${task.branchName}\`
`;
}

export function buildAgentsPointerMarkdown(task: Task): string {
  return `# Workspace Instructions (${task.code})

This workspace is managed by **AI Task Manager** (auto-loaded by Antigravity and compatible agents).
Before starting work, read:
- \`workdoc/TASK.md\` — task details, repos, and attached \`@\` context
- \`workdoc/AGENT_PROMPT.md\` — exact instructions for updating \`workdoc/status.json\`, \`workdoc/PLAN.md\`, and \`workdoc/PROGRESS.md\`

Always update \`workdoc/status.json\` when starting work (\`in_progress\`), making major progress, encountering blockers (\`blocked\`), finishing coding (\`under_completion\`), opening PRs (\`pr_created\` with \`prUrls\` — including whenever the user manually asks for a PR), completing the task (\`completed\`), or deploying to production (\`in_production\`).
Work only inside the \`${task.code}_<repo_name>/\` worktree directories on branch \`${task.branchName}\`.
`;
}

export function buildClaudePointerMarkdown(task: Task): string {
  return `# Workspace Instructions (${task.code})

This workspace is managed by **AI Task Manager**.
Before starting work, read:
- \`workdoc/TASK.md\` — task details, repos, and attached context
- \`workdoc/AGENT_PROMPT.md\` — exact instructions for updating \`workdoc/status.json\`, \`workdoc/PLAN.md\`, and \`workdoc/PROGRESS.md\`

Always update \`workdoc/status.json\` when starting work, making major progress, encountering blockers, finishing coding (\`under_completion\`), opening PRs (\`pr_created\` with \`prUrls\` — including whenever the user manually asks for a PR), completing the task (\`completed\`), or deploying to production (\`in_production\`).
`;
}

export function buildCursorRuleMdc(task: Task): string {
  return `---
description: AI Task Manager sync instructions for ${task.code}
globs:
alwaysApply: true
---

This workspace is managed by **AI Task Manager** for task **${task.code}: ${task.title}**.

1. Read \`workdoc/TASK.md\` and \`workdoc/AGENT_PROMPT.md\` before making changes.
2. Record plans in \`workdoc/PLAN.md\` and completed work in \`workdoc/PROGRESS.md\`.
3. Update \`workdoc/status.json\` at every milestone (\`in_progress\`, \`under_completion\` when coding is complete, \`pr_created\` with \`prUrls\` whenever a PR is raised including manual PR requests, \`completed\`, \`in_production\`, or \`blocked\`).
4. Work only inside the \`${task.code}_<repo_name>/\` worktree directories on branch \`${task.branchName}\`.
`;
}

export function buildCodeWorkspaceJson(task: Task): string {
  const folders = [
    ...task.repos.map((r) => ({
      name: `${task.code}_${r.name}`,
      path: `./${task.code}_${r.name}`,
    })),
    {
      name: 'workdoc',
      path: './workdoc',
    },
  ];
  return JSON.stringify(
    {
      folders,
      settings: {
        'files.watcherExclude': {
          '**/node_modules/**': true,
        },
      },
    },
    null,
    2
  );
}

export function buildStarterPrompt(task: Task): string {
  return `Read workdoc/AGENT_PROMPT.md and workdoc/TASK.md in this workspace (${task.code}: ${task.title}). Write your plan to workdoc/PLAN.md, update workdoc/status.json to "in_progress", and keep workdoc/PROGRESS.md and workdoc/status.json updated as you work.`;
}

export function buildInitialStatus(task: Task): WorkspaceStatusFile {
  return buildStatusFromTask(task, 'task-manager');
}
