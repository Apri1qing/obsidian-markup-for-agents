# Markup for Agents

Annotate passages in your notes and send them, with your comments, to [Claude Code](https://claude.com/claude-code), [Codex](https://github.com/openai/codex), or [Antigravity CLI (`agy`)](https://antigravity.google/docs/cli/overview) running in Obsidian terminals.

[简体中文](README.zh-CN.md)

## What it does

- **Annotations.** Select text, choose *Add to Claude*, *Add to Codex*, or *Add to agy*, and optionally write a comment. The passage is highlighted in the note and numbered. All pending annotations ride along with your next message to that agent, together with the text you currently have selected. Claude and Codex annotations clear after submission; agy annotations clear when the turn finishes successfully.
- **Selection sharing.** Claude Code and Codex use their IDE integrations (`/ide`). Antigravity CLI uses workspace hooks to receive the active note, selection, open tabs and annotations at the start of each turn. You do not paste anything.
- **A panel under each agent terminal** shows what will be shared and how many annotations are waiting, along with connection or setup information.

## Requirements

- Obsidian 1.7.0 or later, desktop only.
- [Claude Code](https://claude.com/claude-code), [Codex CLI](https://github.com/openai/codex), or [Antigravity CLI](https://antigravity.google/docs/cli/overview). agy integration also requires Node.js on the CLI’s `PATH`.
- The [Terminal](https://github.com/polyipseity/obsidian-terminal) plugin, to run the agents inside Obsidian and to get the panel. Sharing the selection works from any terminal started in the vault folder.

## Quick start

### 1. Install the Terminal plugin

Markup for Agents works with the agents you run in Obsidian terminals, which the [Terminal](https://github.com/polyipseity/obsidian-terminal) plugin provides. Install it first: open *Settings → Community plugins → Browse*, search for `Terminal`, install the one by polyipseity and enable it.

![Terminal by polyipseity in the community plugin browser, with its Install button](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/00-install-terminal.png)

### 2. Start an agent in a terminal

Open a terminal at the vault root: search the command palette for `Terminal` and pick the integrated terminal opened at the vault root. Drag its tab into the right sidebar so your note and the agent sit side by side. Run `claude`, `codex`, or `agy` there.

### 3. Connect the agent

- **Claude Code** connects by itself when *Auto-connect to IDE* is enabled (`/config`). Otherwise type `/ide`.
- **Codex** needs `/ide` once per session. Its footer shows `IDE context` when it is on.
- **agy**: run *Markup for Agents: Connect agy to this vault* from Obsidian’s command palette, then restart `agy` at the vault root. The command adds workspace hooks to `.agents/hooks.json`, preserving other hooks. Its panel previews the context for the next turn. Use *Disconnect agy from this vault* to remove this integration.

When Claude or Codex connects, its input shows which note you are in, and the panel under the terminal repeats it.

![Claude Code connected: the input shows the active note and the panel under the terminal repeats it](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/01-connected.png)

For Claude and Codex, the panel says *Not connected* and tells you to type `/ide` until connected. Codex before `/ide`:

![Codex before /ide: the panel under the terminal says "Not connected · type /ide"](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/06-codex-not-connected.png)

### 4. Select text in a note

Whatever you select in the editor is what the agent sees. The panel shows it, for example *1 line selected*. Claude and Codex also show their own selection marker. There is nothing to paste.

![Selecting a paragraph; the agent's input and the panel show "1 line selected"](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/02-select.png)

### 5. Add an annotation

With text selected, right-click and choose *Add to Claude*, *Add to Codex*, or *Add to agy*, or run the same command from the command palette. Write a comment and press *Add annotation*.

To show the agent an image, paste it into the comment. It is saved to your attachment folder, as when you paste an image into a note, and the agent opens it. Images embedded in the annotated passage reach the agent the same way.

![The Add to Claude dialog with the selected passage and a comment](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/03-add-annotation.png)

The passage is highlighted and numbered in the note, and the panel counts the annotations waiting for that agent. Add as many as you like, in as many notes as you like. Claude annotations are orange.

![Two annotated passages in the note; the panel shows "2 annotations" and the message is ready to send](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/04-annotated.png)

Codex annotations are blue; agy annotations are green. After `/ide`, Codex's footer shows `IDE context`, and the panel shows the active note and the annotations waiting.

![Codex with two annotated passages; the footer shows IDE context and the panel shows "2 annotations"](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/07-codex-annotated.png)

### 6. Review, jump and edit

Click the annotation count in the panel to open the list. Click an entry to jump to that passage in its note, or use the trash button to remove it. Click a numbered badge in the note to edit or remove the annotation. Deleting the annotated text removes its annotation.

![The annotation list with a trash button on each entry](https://raw.githubusercontent.com/Apri1qing/obsidian-markup-for-agents/main/images/05-annotation-list.png)

### 7. Send

Write your message in the terminal and press Enter. All pending annotations travel with it, together with your current selection. Claude and Codex annotations clear after submission. agy keeps them until the turn finishes successfully; failed or canceled turns retain them. Annotations added or edited during the turn stay pending for the next message.

### 8. Optional: set a hotkey

No hotkeys are set by default. Open *Settings → Hotkeys*, search for `Markup for Agents`, and assign keys to *Add to Claude*, *Add to Codex*, and *Add to agy*, for example `Cmd+Alt+C` and `Cmd+Alt+X`. They also work while a terminal has focus.

## Commands

| Command | Action |
| --- | --- |
| Add to Claude / Add to Codex / Add to agy | Annotate the selected text |
| Mention selection in Claude | Send an `@` reference to the selection to Claude Code |
| Restart Codex IDE server | Reconnect the Codex channel |
| Connect agy to this vault | Install agy workspace hooks |
| Disconnect agy from this vault | Remove agy workspace hooks |

## What it touches on your machine

- Starts a WebSocket server on `127.0.0.1` (random port, protected by a token) and writes `~/.claude/ide/<port>.lock` so that Claude Code finds it. The file is removed when the plugin unloads.
- For Codex, answers on Codex's local IPC channel (`~/.codex/ipc/ipc.sock`, or `\\.\pipe\codex-ipc` on Windows). If another program such as the Codex desktop app already owns that channel, the plugin joins it as a client instead of competing.
- For agy, starts a token-protected HTTP server on `127.0.0.1` and writes a Node helper and connection file in the plugin directory. Connecting merges a `markup-for-agents` entry into the vault’s `.agents/hooks.json`. The connection file is removed when the plugin unloads; the hooks become inert while Obsidian is closed. Disconnect before uninstalling to remove the workspace entry.
- Reads the visible screen of terminals to see the agent's input and footer, and runs `ps` to tell which terminal runs which agent.
- Saves images pasted into annotation comments to your attachment folder.
- Uses only local connections. The only data that leaves Obsidian is what you hand to the agents: the selected text, open tab names, annotations and the paths of their images.

## Limitations

- The Claude Code and Codex IDE protocols are not formally documented. This plugin follows their observed behaviour and may break when they change.
- agy uses the documented [PreInvocation and Stop hooks](https://antigravity.google/docs/hooks?tab=cli). Context is captured at the start of a turn. Launch agy locally at the vault root with Node.js available; restart it after connecting or disconnecting. Pending annotations are shared by agy sessions in that vault.
- The panel relies on the Terminal plugin's internal terminal object.
- Windows support follows Codex's named-pipe design but has not been tested.

## License

[MIT](LICENSE)
