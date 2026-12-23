# Settings, teams, and integrations

## Find the right settings

- For personal details or display settings, open **Settings** → **Profile** or **Preferences**.
- For a team's roster, expand the team in the sidebar and open **Members**. Team Owners and workspace Admins can manage team membership. Use that team's **Settings** for its visibility, workflow states, bug triage, or agent credentials.
- Workspace Admins use **Settings** → **Administration** for workspace-level **Members**, **Teams**, **Agents**, **Security**, **Autonomy**, **Fields**, **Service actors**, **Labels**, and **Server features**. The workspace **Agents** tab links to each team's settings; credentials are created at team level. The separate **Agents** directory is for agent activity and details.

Workspace roles and team roles are separate. If a control isn't visible, verify both your role and the active team. See [Permissions](../permissions.md) before granting access or changing visibility.

## Choose the language

The interface reads in English or 简体中文. Until you choose, it follows the language of your browser: a Chinese browser language gets 简体中文, anything else gets English.

To choose, open **Settings** → **Preferences** → **Language** (**工作区设置** → **偏好** → **语言**) and pick **English** or **简体中文**. Each language is named in itself, so you find yours whichever language is showing. The same switch is in the sidebar's **Tweaks** (**界面调整**) panel, in the command palette (**⌘K** or **Ctrl+K**, then *Switch language* / *切换语言*), and at the bottom of the sign-in page and the first-run guide.

界面已是中文时，点侧栏底部的「界面调整」，或按 **⌘K** / **Ctrl+K** 搜「切换语言」，选 **English** 即可切回。

The choice is kept in this browser. Boards, issue pages and the queues are still translated page by page; until a page is, its text reads in English.

## Connect GitHub

1. Open **Settings** → **GitHub**. A workspace Admin uses **Create GitHub App** once for the deployment, when there isn't already an app.
2. A team Owner or Admin uses **Install on GitHub** for the desired team and grants access to the repositories the team tracks. **Use a token instead** is the alternative for a read-only credential.
3. In the GitHub settings, check the connection's repositories and sync status. Confirm a repository is associated with the right team's project so referenced branches and pull requests can appear on the work.

See [Connecting GitHub](../github-connection.md) for prerequisites, repository routing, and recovery from a disconnected integration. Server deployment, backup, and recovery are in the [operator runbook](../ops.md).
