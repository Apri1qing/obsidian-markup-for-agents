'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { randomBytes } = require('crypto');
const { hookScript } = require('./agy-hook.js');

const HOOK_NAME = 'markup-for-agents';
const SUCCESS = 'NO_TOOL_CALL';

function shellQuote(value) {
	return process.platform === 'win32' ? `"${value}"` : `'${value.replace(/'/g, `'\\''`)}'`;
}

function realPath(target) {
	try { return fs.realpathSync(target); } catch { return path.resolve(target); }
}

function annotationSignature(annotation) {
	const { index: _index, ...rest } = annotation;
	return JSON.stringify(rest);
}

// agy's workspace hooks fetch a snapshot before a turn and acknowledge it when the turn succeeds.
class Agy {
	constructor(plugin) {
		this.plugin = plugin;
		this.context = plugin.context;
		this.configured = false;
		this.failure = '';
		this.turns = new Map();
		this.lastSent = new Map();
		this.generation = 0;
		this.base = this.context.basePath();
		this.directory = path.join(this.base, plugin.manifest.dir);
		this.configPath = path.join(this.base, '.agents', 'hooks.json');
		this.scriptPath = path.join(this.directory, 'agy-hook.cjs');
		this.connectionPath = path.join(this.directory, 'agy-connection.json');
		this.command = `node ${shellQuote(this.scriptPath)} ${shellQuote(this.connectionPath)}`;
	}

	readConfig() {
		try {
			const config = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
			if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid hooks.json');
			return config;
		} catch (error) {
			if (error.code === 'ENOENT') return {};
			throw error;
		}
	}

	owns(entry) {
		return ['PreInvocation', 'Stop'].some((event) => Array.isArray(entry?.[event]) &&
			entry[event].some((handler) => handler.command === this.command));
	}

	complete(entry) {
		return entry?.enabled !== false && ['PreInvocation', 'Stop'].every((event) => Array.isArray(entry?.[event]) &&
			entry[event].some((handler) => handler.command === this.command));
	}

	async start() {
		try {
			const entry = this.readConfig()[HOOK_NAME];
			this.configured = this.complete(entry);
			if (this.configured) await this.listen();
			this.plugin.panel.update();
		} catch (error) { this.fail(error); }
	}

	async connect() {
		if (this.connecting) return this.connecting;
		this.connecting = this.install();
		try { await this.connecting; } finally { this.connecting = null; }
	}

	async install() {
		const wasListening = !!this.server;
		try {
			const config = this.readConfig();
			if (config[HOOK_NAME] && !this.owns(config[HOOK_NAME])) throw new Error(`Hook "${HOOK_NAME}" already exists in ${this.configPath}`);
			await this.listen();
			// Read again after starting the listener so intervening edits remain intact.
			const latest = this.readConfig();
			const entry = latest[HOOK_NAME] || {};
			if (latest[HOOK_NAME] && !this.owns(entry)) throw new Error(`Hook "${HOOK_NAME}" already exists in ${this.configPath}`);
			for (const event of ['PreInvocation', 'Stop']) {
				if (entry[event] !== undefined && !Array.isArray(entry[event])) throw new Error(`Invalid ${event} hooks`);
				entry[event] = (entry[event] || []).filter((handler) => handler.command !== this.command);
				entry[event].push({ type: 'command', command: this.command, timeout: 5 });
			}
			entry.enabled = true;
			latest[HOOK_NAME] = entry;
			this.writeConfig(latest);
			this.configured = true;
			this.failure = '';
			this.plugin.panel.update();
		} catch (error) {
			if (!wasListening) this.stop();
			throw error;
		}
	}

	async disconnect() {
		if (this.connecting) await this.connecting;
		const config = this.readConfig();
		if (config[HOOK_NAME]) {
			const entry = config[HOOK_NAME];
			if (!this.owns(entry)) throw new Error(`Hook "${HOOK_NAME}" belongs to another configuration`);
			for (const event of ['PreInvocation', 'Stop']) {
				if (!Array.isArray(entry[event])) continue;
				entry[event] = entry[event].filter((handler) => handler.command !== this.command);
				if (!entry[event].length) delete entry[event];
			}
			if (!Object.keys(entry).some((key) => key !== 'enabled')) delete config[HOOK_NAME];
			this.writeConfig(config);
		}
		this.configured = false;
		this.stop();
		this.failure = '';
		this.plugin.panel.update();
	}

	writeConfig(config) {
		fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
		const temporary = `${this.configPath}.${process.pid}.tmp`;
		const mode = fs.existsSync(this.configPath) ? fs.statSync(this.configPath).mode & 0o777 : 0o600;
		try {
			fs.writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', { mode });
			fs.chmodSync(temporary, mode);
			fs.renameSync(temporary, this.configPath);
		} finally {
			if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
		}
	}

	async listen() {
		if (this.listening) return this.listening;
		if (this.server) return;
		this.listening = this.openServer();
		try { await this.listening; } finally { this.listening = null; }
	}

	async openServer() {
		const generation = this.generation;
		const token = randomBytes(32).toString('hex');
		const server = http.createServer((request, response) => this.handle(request, response, token));
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		if (generation !== this.generation) { server.close(); throw new Error('agy connection stopped'); }
		this.server = server;
		this.token = token;
		server.on('error', (error) => this.fail(error));
		try {
			fs.writeFileSync(this.scriptPath, hookScript);
			fs.writeFileSync(this.connectionPath, JSON.stringify({ port: server.address().port, token }), { mode: 0o600 });
		} catch (error) { this.stop(); throw error; }
	}

	fail(error) {
		this.failure = error.message;
		console.warn('[Markup for Agents] agy connection failed', error);
		this.plugin.panel.update();
	}

	stop() {
		this.generation++;
		this.server?.close();
		this.server = null;
		this.turns.clear();
		this.lastSent.clear();
		try {
			if (JSON.parse(fs.readFileSync(this.connectionPath, 'utf8')).token === this.token) fs.unlinkSync(this.connectionPath);
		} catch (error) {
			if (error.code !== 'ENOENT') console.warn('[Markup for Agents] Could not remove agy connection', error);
		}
	}

	handle(request, response, token) {
		const reply = (status, body = {}) => {
			response.writeHead(status, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify(body));
		};
		if (request.headers.authorization !== `Bearer ${token}`) return reply(401);
		if (request.method !== 'POST' || request.url !== '/hook') return reply(404);
		let input = '', size = 0;
		request.setEncoding('utf8');
		request.setTimeout(3000, () => request.destroy());
		request.on('data', (chunk) => {
			size += Buffer.byteLength(chunk);
			if (size > 1024 * 1024) return request.destroy();
			input += chunk;
		});
		request.on('end', () => {
			try { reply(200, this.event(JSON.parse(input))); }
			catch (error) { console.warn('[Markup for Agents] Invalid agy hook request', error); reply(400); }
		});
		request.on('error', () => {});
	}

	inWorkspace(cwd) {
		if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
		const relative = path.relative(realPath(this.base), realPath(cwd));
		return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
	}

	isSubagent(event) {
		return typeof event.rootConversationId === 'string' && event.rootConversationId !== '' &&
			event.rootConversationId !== event.conversationId;
	}

	event(event) {
		if (!this.configured || !this.inWorkspace(event.cwd) || typeof event.conversationId !== 'string') return {};
		if (this.isSubagent(event)) return event.hookEventName === 'Stop' ? { decision: 'stop' } : {};
		const id = event.conversationId;
		if (event.hookEventName === 'Delivered') {
			const turn = this.turns.get(id);
			if (turn?.receipt === event.receipt) turn.delivered = true;
			return {};
		}
		if (event.hookEventName === 'Stop') {
			const turn = this.turns.get(id);
			if (turn?.delivered && event.fullyIdle && event.terminationReason === SUCCESS && !event.error) {
				if (turn.text) {
					this.lastSent.delete(id);
					this.lastSent.set(id, turn.text);
					if (this.lastSent.size > 100) this.lastSent.delete(this.lastSent.keys().next().value);
				}
				if (turn.items.size) {
					const annotations = this.plugin.annotations;
					const remaining = annotations.annotations.filter((a) => turn.items.get(a.id) !== annotationSignature(a));
					if (remaining.length !== annotations.annotations.length) {
						annotations.annotations = remaining;
						annotations.changed();
					}
				}
			}
			if (event.fullyIdle || event.error || event.terminationReason === 'USER_CANCELED') this.turns.delete(id);
			return { decision: 'stop' };
		}
		if (event.hookEventName !== 'PreInvocation' || event.invocationNum !== 0 || !Number.isInteger(event.initialNumSteps)) return {};
		const previous = this.turns.get(id);
		if (previous?.step === event.initialNumSteps) return previous.output;
		const selection = this.context.selection('agy');
		const items = selection?.annotations ? this.plugin.annotations.items('agy') : [];
		const openFiles = this.context.openViews().map((view) => path.join(this.base, view.file.path));
		if (!selection && !openFiles.length) return {};
		let text = '# Obsidian context\n' + JSON.stringify({ workspace: this.base, openFiles,
			...(selection ? { file: path.join(this.base, selection.file.path), from: selection.from, to: selection.to } : {}) });
		if (selection?.text) text += `\n\n${selection.text}`;
		if (!items.length && this.lastSent.get(id) === text) return {};
		const receipt = randomBytes(16).toString('hex');
		const output = { injectSteps: [{ systemMessage: { systemMessage: text } }], receipt };
		this.turns.set(id, { step: event.initialNumSteps, output, receipt, text, delivered: false,
			items: new Map(items.map((a) => [a.id, annotationSignature(a)])) });
		return output;
	}
}

module.exports = { Agy };
