'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Agy } = require('../src/agy.js');
const { identifyTerminal } = require('../src/agent-process.js');

function fixture(t) {
	const root = path.join(__dirname, '..', 'log');
	fs.mkdirSync(root, { recursive: true });
	const base = fs.mkdtempSync(path.join(root, "agy-test '"));
	const dir = '.obsidian/plugins/markup-for-agents';
	fs.mkdirSync(path.join(base, dir), { recursive: true });
	const file = { path: 'Synthetic note.md', name: 'Synthetic note.md' };
	const annotations = {
		annotations: [{ id: 1, target: 'agy', text: 'AGY-ANNOTATION', comment: 'Explain this' },
			{ id: 2, target: 'codex', text: 'CODEX-ONLY' }],
		items(target) { return this.annotations.filter((a) => a.target === target); },
		changed() {},
	};
	const context = { basePath: () => base, openViews: () => [{ file }],
		selection: (target) => ({ file, from: { line: 0, ch: 0 }, to: { line: 0, ch: 12 },
			annotations: annotations.items(target).length, text: 'AGY-SELECTION\n' + annotations.items(target).map((a) => a.text + ': ' + a.comment).join('\n') }) };
	const plugin = { context, annotations, manifest: { dir }, panel: { update() {} } };
	const agy = new Agy(plugin);
	t.after(() => { agy.stop(); fs.rmSync(base, { recursive: true, force: true }); });
	const event = { hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, conversationId: 'session', cwd: base };
	return { agy, plugin, base, event };
}

function hook(agy, event) {
	return new Promise((resolve, reject) => {
		const child = execFile(process.execPath, [agy.scriptPath, agy.connectionPath], { timeout: 5000 }, (error, stdout, stderr) => {
			if (error) return reject(error);
			try { assert.equal(stderr, ''); resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
		});
		child.stdin.end(JSON.stringify(event));
	});
}

function stop(event, overrides = {}) {
	return { ...event, hookEventName: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', ...overrides };
}

test('detects agy under a terminal shell without confusing a sibling CLI', async () => {
	const view = { emulator: { pseudoterminal: Promise.resolve({ shell: Promise.resolve({ pid: 10 }) }) } };
	const rows = [{ pid: 11, parent: 10, command: '/bin/zsh' }, { pid: 12, parent: 11, command: '/Users/example/.local/bin/agy' },
		{ pid: 21, parent: 20, command: '/bin/codex' }];
	assert.deepEqual(await identifyTerminal(view, [{ pid: 10, parent: 1, command: '/bin/agy' }]), { target: 'agy', pid: 10 });
	assert.deepEqual(await identifyTerminal(view, rows), { target: 'agy', pid: 12 });
	rows.push({ pid: 13, parent: 11, command: '/bin/claude' });
	assert.equal(await identifyTerminal(view, rows), null);
});

test('connection preserves other hooks, reloads, and disconnects only its own entry', async (t) => {
	const { agy, plugin } = fixture(t);
	let panelUpdates = 0;
	plugin.panel.update = () => { panelUpdates++; };
	const other = { formatter: { PostToolUse: [{ matcher: 'write_file', hooks: [{ command: 'format' }] }] } };
	agy.writeConfig(other);
	await agy.connect();
	assert.deepEqual(agy.readConfig().formatter, other.formatter);
	assert.equal(agy.readConfig()['markup-for-agents'].PreInvocation[0].command, agy.command);
	assert.equal(fs.statSync(agy.connectionPath).mode & 0o777, 0o600);
	agy.stop();
	assert.equal(fs.existsSync(agy.connectionPath), false);
	panelUpdates = 0;
	await agy.start();
	assert.equal(agy.configured, true);
	assert.equal(panelUpdates, 1);
	await agy.disconnect();
	assert.deepEqual(agy.readConfig(), other);
	assert.equal(agy.configured, false);
	assert.equal(fs.existsSync(agy.connectionPath), false);
});

test('preserves handlers in the same definition and keeps private config permissions', async (t) => {
	const { agy } = fixture(t);
	await agy.connect();
	const config = agy.readConfig();
	const entry = config['markup-for-agents'];
	entry.PreInvocation.push({ command: 'another-hook' });
	entry.PostToolUse = [{ matcher: 'write_file', hooks: [{ command: 'formatter' }] }];
	agy.writeConfig(config);
	fs.chmodSync(agy.configPath, 0o600);
	await agy.connect();
	assert.equal(agy.readConfig()['markup-for-agents'].PreInvocation.length, 2);
	assert.deepEqual(agy.readConfig()['markup-for-agents'].PostToolUse, entry.PostToolUse);
	assert.equal(fs.statSync(agy.configPath).mode & 0o777, 0o600);
	await agy.disconnect();
	assert.deepEqual(agy.readConfig()['markup-for-agents'], { enabled: true, PreInvocation: [{ command: 'another-hook' }], PostToolUse: entry.PostToolUse });
});

test('concurrent connects share a listener and configuration failure rolls back startup', async (t) => {
	const { agy } = fixture(t);
	let starts = 0;
	const open = agy.openServer.bind(agy);
	agy.openServer = async () => { starts++; return open(); };
	await Promise.all([agy.connect(), agy.connect()]);
	assert.equal(starts, 1);
	await agy.disconnect();
	agy.writeConfig = () => { throw new Error('Read-only config'); };
	await assert.rejects(agy.connect(), /Read-only/);
	assert.equal(agy.server, null);
	assert.equal(fs.existsSync(agy.connectionPath), false);
});

test('unloading during startup closes the pending listener', async (t) => {
	const { agy } = fixture(t);
	const pending = agy.connect();
	agy.stop();
	await assert.rejects(pending, /stopped/);
	assert.equal(agy.server, null);
	assert.equal(fs.existsSync(agy.connectionPath), false);
});

test('does not overwrite malformed configuration or a conflicting hook', async (t) => {
	const { agy } = fixture(t);
	agy.writeConfig({ 'markup-for-agents': { PreInvocation: [{ command: 'other-command' }] } });
	const original = fs.readFileSync(agy.configPath, 'utf8');
	await assert.rejects(agy.connect(), /already exists/);
	assert.equal(fs.readFileSync(agy.configPath, 'utf8'), original);
	fs.writeFileSync(agy.configPath, '{broken');
	await assert.rejects(agy.connect(), /JSON|property/i);
	assert.equal(fs.readFileSync(agy.configPath, 'utf8'), '{broken');
});

test('real hook process delivers agy context and clears it only on a successful stop', async (t) => {
	const { agy, plugin, event } = fixture(t);
	await agy.connect();
	const output = await hook(agy, event);
	const message = output.injectSteps[0].systemMessage.systemMessage;
	assert.match(message, /AGY-SELECTION/);
	assert.match(message, /AGY-ANNOTATION/);
	assert.doesNotMatch(message, /CODEX-ONLY/);
	assert.equal(plugin.annotations.items('agy').length, 1);
	assert.deepEqual(await hook(agy, { ...event, invocationNum: 1, initialNumSteps: 4 }), {});
	assert.deepEqual(await hook(agy, stop(event)), { decision: 'stop' });
	assert.equal(plugin.annotations.items('agy').length, 0);
	assert.equal(plugin.annotations.items('codex').length, 1);
});

test('an unacknowledged or absent payload cannot clear annotations', async (t) => {
	const { agy, plugin, event } = fixture(t);
	await agy.connect();
	const output = agy.event(event);
	assert.ok(output.receipt);
	agy.event(stop(event));
	assert.equal(plugin.annotations.items('agy').length, 1);
	plugin.context.selection = () => null;
	await hook(agy, { ...event, initialNumSteps: 8 });
	await hook(agy, stop(event));
	assert.equal(plugin.annotations.items('agy').length, 1);
});

test('failed, canceled, incomplete and background turns retain pending annotations', async (t) => {
	const { agy, plugin, event } = fixture(t);
	await agy.connect();
	for (const status of [{ terminationReason: 'ERROR', error: 'Quota exceeded' }, { terminationReason: 'USER_CANCELED' },
		{ terminationReason: 'MAX_INVOCATIONS' }, { fullyIdle: false }]) {
		await hook(agy, event);
		await hook(agy, stop(event, status));
		assert.equal(plugin.annotations.items('agy').length, 1);
	}
});

test('annotations edited or added while a turn runs survive its acknowledgement', async (t) => {
	const { agy, plugin, event } = fixture(t);
	await agy.connect();
	await hook(agy, event);
	plugin.annotations.annotations[0].comment = 'Updated comment';
	plugin.annotations.annotations.push({ id: 3, target: 'agy', text: 'NEW-ANNOTATION' });
	await hook(agy, stop(event));
	assert.deepEqual(plugin.annotations.items('agy').map((a) => a.id), [1, 3]);
	const next = { ...event, initialNumSteps: 8 };
	const output = await hook(agy, next);
	const message = output.injectSteps[0].systemMessage.systemMessage;
	assert.match(message, /Updated comment/);
	assert.match(message, /NEW-ANNOTATION/);
	await hook(agy, stop(next));
	assert.equal(plugin.annotations.items('agy').length, 0);
});

test('deduplicates unchanged context across successful turns without suppressing retries or updates', async (t) => {
	const { agy, plugin, event } = fixture(t);
	let changedCalls = 0;
	plugin.annotations.annotations = [];
	plugin.annotations.changed = () => { changedCalls++; };
	let selected = 'FIRST-SELECTION';
	const file = { path: 'Synthetic note.md', name: 'Synthetic note.md' };
	plugin.context.selection = () => ({ file, from: { line: 0, ch: 0 }, to: { line: 0, ch: 15 }, text: selected });
	await agy.connect();
	const first = await hook(agy, event);
	assert.match(first.injectSteps[0].systemMessage.systemMessage, /FIRST-SELECTION/);
	await hook(agy, stop(event, { terminationReason: 'USER_CANCELED' }));
	const retry = await hook(agy, { ...event, initialNumSteps: 2 });
	assert.match(retry.injectSteps[0].systemMessage.systemMessage, /FIRST-SELECTION/);
	await hook(agy, stop(event));
	assert.equal(changedCalls, 0);
	assert.deepEqual(await hook(agy, { ...event, initialNumSteps: 4 }), {});
	selected = 'SECOND-SELECTION';
	const updated = await hook(agy, { ...event, initialNumSteps: 6 });
	assert.match(updated.injectSteps[0].systemMessage.systemMessage, /SECOND-SELECTION/);
});

test('ignores subagent turns and clears delivered annotations even after reindexing', async (t) => {
	const { agy, plugin, event } = fixture(t);
	plugin.annotations.annotations = [
		{ id: 1, index: 1, target: 'agy', text: 'FIRST-ANN', comment: 'First' },
		{ id: 2, index: 2, target: 'agy', text: 'SECOND-ANN', comment: 'Second' },
	];
	await agy.connect();
	const subagent = { ...event, conversationId: 'subagent-1', rootConversationId: event.conversationId };
	assert.deepEqual(await hook(agy, subagent), {});
	assert.deepEqual(await hook(agy, stop(subagent)), { decision: 'stop' });
	assert.equal(plugin.annotations.items('agy').length, 2);
	const main = { ...event, rootConversationId: event.conversationId };
	const output = await hook(agy, main);
	assert.match(output.injectSteps[0].systemMessage.systemMessage, /SECOND-ANN/);
	// Deleting the first annotation renumbers the second; the unchanged second annotation should still clear.
	plugin.annotations.annotations = [{ id: 2, index: 1, target: 'agy', text: 'SECOND-ANN', comment: 'Second' }];
	await hook(agy, stop(main));
	assert.equal(plugin.annotations.items('agy').length, 0);
});

test('accepts symlinked workspace paths', async (t) => {
	const { agy, event, base } = fixture(t);
	const alias = `${base}-symlink`;
	fs.symlinkSync(base, alias);
	t.after(() => fs.rmSync(alias, { force: true }));
	await agy.connect();
	const output = await hook(agy, { ...event, cwd: alias });
	assert.match(output.injectSteps[0].systemMessage.systemMessage, /AGY-SELECTION/);
});

test('auth and workspace boundaries protect context; an offline bridge returns an empty result', async (t) => {
	const { agy, event, base, plugin } = fixture(t);
	await agy.connect();
	const connection = JSON.parse(fs.readFileSync(agy.connectionPath, 'utf8'));
	const response = await fetch(`http://127.0.0.1:${connection.port}/hook`, { method: 'POST', body: JSON.stringify(event) });
	assert.equal(response.status, 401);
	assert.deepEqual(await hook(agy, { ...event, cwd: base + '-other' }), {});
	assert.deepEqual(await hook(agy, { ...event, cwd: '' }), {});
	assert.deepEqual(await hook(agy, { ...event, cwd: '../outside' }), {});
	assert.equal(plugin.annotations.items('agy').length, 1);
	agy.stop();
	assert.deepEqual(await hook(agy, event), {});
});
