import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONNECT_APPS, MCP_NAME, connectPrompt, connectPromptText, healthUrl, mcpUrl } from '../src/app/ai-connect/prompt.ts';
import { recorderPort } from '../src/app/ai-connect/panel.ts';
import { replyLine } from '../src/app/run-local/prompt.ts';
import { LOCAL_SERVICE, readHealth } from '../src/app/served.ts';
import { leadWords } from '../src/app/status-leads.ts';
import { LANGUAGES } from '../src/app/i18n.ts';
import { SECTIONS } from '../src/app/guide/content.ts';
import { MCP_PATH } from '../src/server/v2/mcp.mts';
import { mcpTools, type McpData } from '../src/server/v2/mcp-tools.mts';

const read = (...parts: string[]): string => fs.readFileSync(path.join(process.cwd(), ...parts), 'utf8');
const PROMPT = connectPromptText(8787);

test('the prompt names the door on the recorder\'s own port, what its health answer says, and the tool to call first', () => {
  assert.equal(mcpUrl(8787), 'http://127.0.0.1:8787/mcp');
  assert.equal(mcpUrl(8788, '/mcp'), 'http://127.0.0.1:8788/mcp');
  assert.equal(healthUrl(8788), 'http://127.0.0.1:8788/api/health');
  assert.match(PROMPT, /^Connect yourself to LiquidityMapperFast on my computer/);
  assert.ok(PROMPT.includes('read-only MCP server (Streamable HTTP, no login or key): http://127.0.0.1:8787/mcp\n'));
  assert.ok(PROMPT.includes('Open http://127.0.0.1:8787/api/health.'));
  assert.ok(PROMPT.includes(`"service":"${LOCAL_SERVICE}"`) && PROMPT.includes(`"mcp":"${MCP_PATH}"`));
  assert.ok(read('src', 'server', 'v2', 'api.mts').includes('mcp: mcpRoute ? MCP_PATH : null, port: req.socket.localPort'), 'what the health answer carries');
  // The tool the prompt calls is one the recorder offers.
  const tools = mcpTools({} as McpData).map(tool => tool.name);
  assert.ok(tools.includes('get_coverage'));
  assert.ok(PROMPT.includes('call get_coverage'));
  // Another port is named everywhere the address is.
  const other = connectPromptText(9000);
  assert.ok(!other.includes('8787') && other.includes('http://127.0.0.1:9000/mcp') && other.includes('http://127.0.0.1:9000/api/health'));
});

test('the prompt keeps the app inside its bounds and covers the ways it can go wrong', () => {
  for (const rule of [
    'running in the same environment as the recorder', 'From WSL, a container, a virtual machine or a remote session',
    'If you are a chat in a browser or run in the cloud, you cannot reach 127.0.0.1 on my computer',
    "If your sandbox blocks a step, that does not mean the recorder is down: ask for my approval to run it outside the sandbox through your tool's own approval request",
    "check that command's help first", 'Edit a settings file only if there is no command, and ask me first', 'never replace the file',
    'Read-only: do not change the recorder, its folder, its data or any .env file', 'never make it reachable from outside this computer',
    'List your MCP servers', 'ask me before you replace it', 'for my user rather than one project',
    'do not send requests to the address by hand', 'start it again with npm run live',
  ]) assert.ok(PROMPT.includes(rule), rule);
  assert.ok(!/HyperLiquidMap/i.test(PROMPT), 'the project is named by its own name');
  // One line a step, steps 1 to 5 in order, and every "step n" points at one of them.
  assert.deepEqual([...PROMPT.matchAll(/^(\d)\. /gm)].map(m => Number(m[1])), [1, 2, 3, 4, 5]);
  for (const target of [...PROMPT.matchAll(/step (\d)/g)].map(m => Number(m[1]))) assert.ok(target >= 1 && target <= 5);
  // ASCII but for nothing: an app's terminal or a pasted chat may not keep other characters.
  assert.ok(/^[\x20-\x7e\n]*$/.test(PROMPT));
});

test('each app\'s own line, the same in the prompt and the panel', () => {
  const url = mcpUrl(8787);
  assert.deepEqual(CONNECT_APPS.map(({ app, command }) => [app, command(url)]), [
    ['Claude Code', 'claude mcp add --transport http --scope user liquiditymapper http://127.0.0.1:8787/mcp'],
    ['Codex', 'codex mcp add liquiditymapper --url http://127.0.0.1:8787/mcp'],
    ['Gemini CLI', 'gemini mcp add --transport http --scope user liquiditymapper http://127.0.0.1:8787/mcp'],
    ['Antigravity CLI', 'agy mcp add liquiditymapper http://127.0.0.1:8787/mcp'],
  ]);
  assert.equal(MCP_NAME, 'liquiditymapper');
  for (const { app, command } of CONNECT_APPS) assert.ok(PROMPT.includes(`   ${app}: ${command(url)}\n`), app);
  // An editor is told what to add, never given a whole settings file to paste over its other servers.
  assert.ok(PROMPT.includes('An editor (VS Code, Cursor and others): in its MCP settings, a server reached over HTTP with this name and address.'));
  assert.ok(!/mcpServers|"servers"/.test(PROMPT));
  const panel = read('src', 'app', 'ai-connect', 'panel.ts');
  assert.ok(panel.includes('CONNECT_APPS.map') && panel.includes('mcpUrl(port, ctx.served.mcp)'));
  assert.ok(panel.includes("showGuide('connect-ai')"));
});

test('a page in another language asks for answers in it; an English page adds nothing', () => {
  assert.equal(connectPrompt(8787, '/mcp', 'en', 'English'), PROMPT);
  for (const { code, name } of LANGUAGES.filter(l => l.code !== 'en')) assert.equal(connectPrompt(8787, '/mcp', code, name), `${PROMPT}\n\n${replyLine(code, name)}`);
});

test('what the health answer says about the server the page came from', () => {
  assert.deepEqual(readHealth({ ok: true, service: LOCAL_SERVICE, mode: 'live-capable', now: 1, mcp: '/mcp', port: 8787 }), { local: true, mcp: '/mcp', port: 8787, failed: false });
  assert.deepEqual(readHealth({ ok: true, service: LOCAL_SERVICE, mcp: null }), { local: true, mcp: null, port: null, failed: false }, 'a recorder with the door off');
  assert.deepEqual(readHealth({ ok: true, service: LOCAL_SERVICE }), { local: true, mcp: null, port: null, failed: false }, 'a recorder from before the door');
  assert.deepEqual(readHealth({ ok: true, service: 'something-else', mcp: '/mcp', port: 80 }), { local: false, mcp: null, port: null, failed: false });
  for (const body of [null, 'ok', [], { ok: 'true', service: LOCAL_SERVICE }]) assert.equal(readHealth(body).local, false, JSON.stringify(body));
  assert.equal(readHealth({ ok: true, service: LOCAL_SERVICE, mcp: 'http://elsewhere/mcp' }).mcp, null, 'a path on this server only');
  for (const port of [0, -1, 65_536, 1.5, '8787']) assert.equal(readHealth({ ok: true, service: LOCAL_SERVICE, port }).port, null, String(port));
  // The address names the recorder's own port: the one it says, else the page's.
  assert.equal(recorderPort({ port: 8787 }, { port: '5173', protocol: 'http:' }), 8787, 'a page through the development proxy');
  assert.equal(recorderPort({ port: null }, { port: '8788', protocol: 'http:' }), 8788);
  assert.equal(recorderPort({ port: null }, { port: '', protocol: 'http:' }), 80);
  assert.equal(recorderPort({ port: null }, { port: '', protocol: 'https:' }), 443);
});

test('the status bar\'s first buttons: both words, then Connect AI\'s goes, then Run locally\'s', () => {
  const asked: number[] = [];
  const widths = { 2: 900, 1: 820, 0: 780 } as Record<number, number>;
  const need = (words: number): number => { asked.push(words); return widths[words]!; };
  assert.equal(leadWords(2, need, 1000), 2);
  assert.equal(leadWords(2, need, 850), 1);
  assert.equal(leadWords(2, need, 800), 0, 'the marks alone, where even one word does not fit');
  assert.equal(leadWords(2, need, 900.4), 2, 'half a pixel of rounding');
  assert.deepEqual(asked, [2, 2, 1, 2, 1, 2], 'most words first, one fewer at a time');
  assert.equal(leadWords(2, () => 0, 1000), null, 'not measured (a phone): no answer');
  const main = read('src', 'app', 'main.ts');
  assert.ok(main.includes('new StatusLeads(statusbar, [runLocal.root, connectAi.root])'), 'Run locally first: its word is the last to go');
  assert.ok(main.includes('toolbar.hostStatusControls(statusbar.controls, statusbar.notices, [runLocal.root, connectAi.root])'));
});

test('the guide has the section the panel links to, and says what the feature is first', () => {
  const section = SECTIONS.find(s => s.id === 'connect-ai');
  assert.ok(section, 'the guide has the section');
  const first = section.blocks[0];
  assert.ok(first?.t === 'p' && first.text.startsWith('**Connect AI**'));
});
