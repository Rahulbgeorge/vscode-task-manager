# AI Task Manager (Antigravity IDE / VS Code / Cursor Extension)

A checklist-driven task manager where every task owns an isolated multi-repo workspace built with **git worktrees**, communicates progress back via **`workdoc/status.json`**, and discovers repositories automatically from configured folder spaces for instant **`@repo_name`** autocomplete.

## Features
- **Repo Folder Spaces (`aiTaskManager.repoRoots`)**: Add parent folders once in Settings; the extension scans and caches all git repositories automatically (skipping `node_modules`, build folders, and the task `workspacesRoot`).
- **`@repo_name` & `@repo_name/path` Context Picker**: Pick workspace repos and attach specific folders/files inside task descriptions like an AI chat window — no manual folder browsing needed.
- **5-Character Task Codes**: Auto-suggested, editable, validated (`/^[A-Z0-9]{5}$/`), unique codes (e.g., `SEC01`) that prefix each worktree folder (`SEC01_<repo_name>`).
- **Isolated Multi-Repo Workspaces**: Provisions git worktrees from each repo's base branch (`development` preferred) on branch `task/<CODE>`, plus a `<CODE>.code-workspace` multi-root file.
- **`workdoc/` Status Sync Loop**: Generates `TASK.md`, `AGENT_PROMPT.md`, `PLAN.md`, `PROGRESS.md`, `status.json`, `AGENTS.md` (auto-loaded by Antigravity), `CLAUDE.md`, and `.cursor/rules/task-manager.mdc`. Watches `workdoc/` with Node `fs.watch` so atomic updates reflect live in the Dashboard and Status Bar.
- **Lifecycle Pipeline**: `created` → `in_progress` → `under_completion` → `completed` → `pr_created` → `in_production` (plus `blocked`), synced with explicit flags (`is_completed`, `under_completion`, `is_pr_created`, `in_production`).
- **One-Click Launch**: Opens the generated `.code-workspace` in **Antigravity IDE**, Cursor, VS Code, or a custom editor path (with macOS app fallback), copies a starter prompt to clipboard, and optionally launches your configured CLI command (e.g., `agy`, `claude`, or leave blank when using the IDE's built-in agent).

## Development
```bash
npm install
npm run typecheck
npm run build
npm test
```

Press **F5** in Antigravity IDE, VS Code, or Cursor (via `.vscode/launch.json`) to run the extension in an Extension Development Host.

## Installing in Antigravity IDE
```bash
npm run package
"/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide" --install-extension ai-task-manager-0.1.0.vsix
```
(Or open the Extensions pane in Antigravity IDE → **⋯** → **Install from VSIX…** and pick `ai-task-manager-0.1.0.vsix`.)

## Quick Start
1. Click the **AI Task Manager** icon in the Activity Bar (or run `AI Task Manager: Open Dashboard`).
2. Open **Settings → Repo Folder Spaces** and add your repository parent directories (e.g., `~/code`, `~/work/services`).
3. Click **New Task**, enter a title, type `@repo_name` to select one or more repos, optionally attach `@repo_name/path` context, and click **Create Workspace**.
4. Inside the launched workspace, let Claude or Cursor read `workdoc/AGENT_PROMPT.md` and `workdoc/TASK.md` — updates written to `workdoc/status.json` appear automatically in your Task Manager dashboard.

## Key Settings
| Setting | Default | Description |
| :--- | :--- | :--- |
| `aiTaskManager.repoRoots` | `[]` | Parent directories scanned for git repos |
| `aiTaskManager.repoScanDepth` | `3` | Max scan depth for `.git` repos |
| `aiTaskManager.defaultBaseBranch` | `development` | Preferred base branch for new worktrees |
| `aiTaskManager.editor` | `antigravity` | Target editor (`antigravity`, `cursor`, `code`, or `custom`) |
| `aiTaskManager.workspacesRoot` | `~/ai-task-workspaces` | Where `<CODE>_<slug>` workspaces are created |
| `aiTaskManager.dataDir` | `~/.ai-task-manager` | Central store (`tasks.json`, `projects.json`, `repo-index.json`) |
| `aiTaskManager.launchCommand` | `claude` | Optional AI CLI command (`agy`, `claude`, or blank to use editor agent) |
