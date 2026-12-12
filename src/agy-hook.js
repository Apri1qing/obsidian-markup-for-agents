'use strict';

// Written beside main.js so agy can run it with Node without loading Obsidian.
function runHook() {
	const fs = require('fs');
	const http = require('http');
	let input = '';
	process.stdin.setEncoding('utf8');
	process.stdin.on('data', (chunk) => { input += chunk; });
	process.stdin.on('end', async () => {
		let event;
		try {
			const connection = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
			event = JSON.parse(input);
			if (!['PreInvocation', 'Stop'].includes(event.hookEventName)) return process.stdout.write('{}');
			const send = (payload) => new Promise((resolve, reject) => {
				const request = http.request({ hostname: '127.0.0.1', port: connection.port, path: '/hook', method: 'POST',
					headers: { 'Authorization': `Bearer ${connection.token}`, 'Content-Type': 'application/json' } }, (response) => {
					let body = '';
					response.setEncoding('utf8');
					response.on('data', (chunk) => { body += chunk; });
					response.on('end', () => {
						try {
							if (response.statusCode !== 200) throw new Error('Bridge unavailable');
							resolve(JSON.parse(body));
						} catch (error) { reject(error); }
					});
					response.on('error', reject);
				});
				request.setTimeout(2000, () => request.destroy(new Error('Bridge timed out')));
				request.on('error', reject);
				request.end(JSON.stringify(payload));
			});
			const output = await send(event);
			const receipt = output.receipt;
			delete output.receipt;
			if (event.hookEventName === 'Stop') output.decision = 'stop';
			process.stdout.write(JSON.stringify(output), () => {
				if (receipt) send({ hookEventName: 'Delivered', cwd: event.cwd, conversationId: event.conversationId, receipt }).catch(() => {});
			});
		} catch { process.stdout.write(JSON.stringify(event?.hookEventName === 'Stop' ? { decision: 'stop' } : {})); }
	});
}

module.exports = { hookScript: `'use strict';\n(${runHook.toString()})();\n` };
