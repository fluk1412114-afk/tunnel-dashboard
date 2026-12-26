import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export class LspClient {
  constructor(command, args = [], cwd) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.proc = null;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
    this.diagnostics = new Map();
    this.openDocs = new Map();
    this.initialized = false;
    this.rootUri = null;
  }

  async start(rootPath) {
    if (this.proc) return;
    this.rootUri = pathToFileURL(rootPath).href;
    this.proc = spawn(this.command, this.args, { cwd: this.cwd || rootPath, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' });
    this.proc.stdout.on('data', chunk => this._onData(chunk));
    this.proc.stderr.on('data', () => {});
    this.proc.on('exit', () => { this.proc = null; this.initialized = false; });
    await this.request('initialize', {
      processId: process.pid,
      rootUri: this.rootUri,
      capabilities: { textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true }, references: {}, rename: { prepareSupport: false }, hover: { contentFormat: ['markdown', 'plaintext'] }, publishDiagnostics: {} } },
      workspaceFolders: [{ uri: this.rootUri, name: 'root' }]
    });
    this.notify('initialized', {});
    this.initialized = true;
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = this.buffer.slice(0, headerEnd).toString('ascii');
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) { this.buffer = this.buffer.slice(headerEnd + 4); return; }
      const len = Number(m[1]);
      const total = headerEnd + 4 + len;
      if (this.buffer.length < total) return;
      const body = this.buffer.slice(headerEnd + 4, total).toString('utf8');
      this.buffer = this.buffer.slice(total);
      let msg;
      try { msg = JSON.parse(body); } catch { continue; }
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'LSP error'));
        else resolve(msg.result);
      } else if (msg.method === 'textDocument/publishDiagnostics') {
        const uri = msg.params?.uri;
        if (uri) this.diagnostics.set(uri, msg.params?.diagnostics || []);
      }
    }
  }

  request(method, params) {
    if (!this.proc) throw new Error('LSP server not running.');
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`, 'utf8');
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`${method} timed out`)); }
      }, 30000);
    });
  }

  notify(method, params) {
    if (!this.proc) return;
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params });
    this.proc.stdin.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`, 'utf8');
  }

  async openDocument(filePath, text) {
    const uri = pathToFileURL(filePath).href;
    if (this.openDocs.has(uri)) {
      const v = this.openDocs.get(uri) + 1;
      this.openDocs.set(uri, v);
      this.notify('textDocument/didChange', { textDocument: { uri, version: v }, contentChanges: [{ text }] });
    } else {
      this.openDocs.set(uri, 1);
      this.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text } });
    }
    return uri;
  }

  async documentSymbols(filePath) {
    const text = await (await import('node:fs/promises')).readFile(filePath, 'utf8');
    const uri = await this.openDocument(filePath, text);
    return await this.request('textDocument/documentSymbol', { textDocument: { uri } });
  }

  async references(filePath, line, character) {
    const text = await (await import('node:fs/promises')).readFile(filePath, 'utf8');
    const uri = await this.openDocument(filePath, text);
    return await this.request('textDocument/references', { textDocument: { uri }, position: { line, character }, context: { includeDeclaration: true } });
  }

  async rename(filePath, line, character, newName) {
    const text = await (await import('node:fs/promises')).readFile(filePath, 'utf8');
    const uri = await this.openDocument(filePath, text);
    return await this.request('textDocument/rename', { textDocument: { uri }, position: { line, character }, newName });
  }

  getDiagnostics(filePath) {
    const uri = pathToFileURL(filePath).href;
    return this.diagnostics.get(uri) || [];
  }

  async hover(filePath, line, character) {
    const text = await (await import('node:fs/promises')).readFile(filePath, 'utf8');
    const uri = await this.openDocument(filePath, text);
    return await this.request('textDocument/hover', { textDocument: { uri }, position: { line, character } });
  }

  async stop() {
    if (!this.proc) return;
    try { await this.request('shutdown', {}); } catch {}
    this.notify('exit', {});
    this.proc.kill();
    this.proc = null;
    this.initialized = false;
    this.openDocs.clear();
    this.diagnostics.clear();
  }
}
