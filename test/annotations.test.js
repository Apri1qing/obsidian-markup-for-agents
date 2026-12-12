'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load the shared payload builder without the editor runtime.
const moduleStub = { exports: {} };
const dependencies = {
	obsidian: { Modal: class {}, MarkdownView: class {} },
	'@codemirror/state': { StateEffect: { define: () => ({}) } },
	'@codemirror/view': { WidgetType: class {} },
	'./agent-process.js': {},
	'./i18n.js': {},
};
new Function('require', 'module', 'exports', fs.readFileSync(path.join(__dirname, '../src/annotations.js'), 'utf8'))(
	(id) => dependencies[id] || require(id), moduleStub, moduleStub.exports);
const { Annotations } = moduleStub.exports;

test('all agents retain annotation text when the first note path no longer resolves', () => {
	const context = { basePath: () => '/vault', selection: () => null };
	const plugin = { context, app: { vault: { getAbstractFileByPath: () => null },
		metadataCache: { getFirstLinkpathDest: () => null } } };
	const annotations = new Annotations(plugin);
	for (const target of ['claude', 'codex', 'agy']) {
		annotations.annotations = [
			{ id: 1, target, filePath: 'Old name.md', fileName: 'Old name.md', from: { line: 0, ch: 0 }, to: { line: 0, ch: 5 }, text: 'First', comment: 'Keep this' },
			{ id: 2, target, filePath: 'Other.md', fileName: 'Other.md', from: { line: 0, ch: 0 }, to: { line: 0, ch: 6 }, text: 'Second' },
		];
		const payload = annotations.selectionFor(target);
		assert.equal(payload.file.path, 'Old name.md');
		assert.equal(payload.file.name, 'Old name.md');
		assert.equal(payload.annotations, 2);
		assert.match(payload.text, /First/);
		assert.match(payload.text, /Second/);
		assert.match(payload.text, /Keep this/);
	}
});
