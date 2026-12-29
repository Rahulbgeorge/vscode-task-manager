I want a task manager, basically a checklist of tasks, each task title either becomes a description of its own, or further gets more descriptions.

Each task will be associated with a dedicated workspace in cursor/vscode.


So how the workflow should look like, you will be connected to claude/cursor for each session, lets consider claude for example now

- I create a task against a checkbox, it should also have a dropdown which allocates a priority to it.
- The task will have a description and should be mandatorily connected to a workspace.
- Each workspace is nothing but a bunch of repos from development branch, for each project, take a fresh workspace, and a bunch of fresh repos from development with a reasonable task_name or task_no 
 Lets say task is security improvement pipeline
 Task Name: SEC01_<repo_name>, lets keep the task acronym to 5 alphanumeric characte ronly, so that its short and sweet. This will help us ensure with the same set of repos, we can do multiple tasks parallely.

 - Each workspace should be given a workdoc/ space under which the task, whatall plans are created and what all has been done will be recorded. and when the task is completed. There should be a standard prompt helper .md file in workdoc, which tells where to write the status of this project, so that the task manager can be informed about what i happening inside this workspace

    - Core idea: we are trying to create a mechanism, via whih each workspace will interact back with the main task manager, and there will be a other statuses like, is_completed, undercompletion, is_pr_created and so on basically from creation of a task to raising pull request and pushign to production.

- IMP: the task manager once connected to a workspace, should be able to connect to projects, folders, files like how th ai chat window is capable.


- I dont expect any AI capabilities, the ai ccapabilities will work via the workspaces as of now.

- after creating a task, and makign the right workspace, it should also launch the workspace and start doing the work in it.


- This task manager, will be created as a vscode plugin, with a nice pretty UI which gives overview of the project.

The task manager once connecte
