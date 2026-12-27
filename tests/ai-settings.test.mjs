import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const ui = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('AI provider is inferred from editable Base URL and common provider presets', () => {
  assert.match(server, /function detectAIProvider\(baseUrl\)/);
  for (const provider of ['openai','groq','openrouter','deepseek','mistral','together','gemini']) assert.ok(server.includes("return '"+provider+"'"));
  assert.ok(ui.includes('id="aiBasePreset"'));
  assert.ok(ui.includes('id="aiBaseUrl"'));
  assert.doesNotMatch(ui, /id="aiProvider"/);
});

test('API Base URL and selected model are saved to persistent config', () => {
  assert.match(ui, /id="saveAIBaseUrl"/);
  assert.match(ui, /api\('\/api\/ai\/config',\{baseUrl,model:/);
  assert.match(server, /async function saveAIConfig\(config\)/);
  assert.match(server, /fs\.writeFile\(tmp,JSON\.stringify\(value,null,2\)/);
  assert.match(server, /req\.url==='\/api\/ai\/config'/);
});

test('Models are discovered using the saved API key for OpenAI-compatible and Gemini APIs', () => {
  assert.match(ui, /id="detectAIModels"/);
  assert.match(ui, /api\('\/api\/ai\/models',\{baseUrl/);
  assert.match(server, /async function discoverAIModels\(baseUrl,provider,apiKey\)/);
  assert.match(server, /baseUrl\+'\/models'/);
  assert.match(server, /'x-goog-api-key':apiKey/);
  assert.match(server, /supportedGenerationMethods/);
  assert.match(server, /req\.url==='\/api\/ai\/models'/);
});

test('API Keys are stored encrypted and support multiple entries', () => {
  assert.ok(ui.includes('id="aiKeyEntries"'));
  assert.ok(ui.includes('id="addAIKey"'));
  assert.ok(ui.includes('id="aiKeyLabel"'));
  assert.match(server, /ProtectedData\]::Protect/);
  assert.match(server, /async function saveAIKeyEntry\(/);
  assert.match(server, /keySaved:true/);
});


test('API Base URL presets remain editable and multiple encrypted API Keys can be managed', () => {
  assert.ok(ui.includes('id="aiBasePreset"'));
  for (const provider of ['OpenAI','Google Gemini','Groq','OpenRouter','DeepSeek','Mistral','Together AI']) assert.match(ui, new RegExp(provider));
  assert.ok(ui.includes('id="aiKeyEntries"'));
  assert.ok(ui.includes('id="addAIKey"'));
  assert.ok(ui.includes('id="aiKeyLabel"'));
  assert.match(server, /async function saveAIKeyEntry\(/);
  assert.match(server, /ProtectedData\]::Protect/);
  assert.match(server, /req\.url==='\/api\/ai\/keys\/active'/);
  assert.match(server, /req\.method==='DELETE'&&req\.url\.startsWith\('\/api\/ai\/keys\/'\)/);
  assert.match(server, /ai-activity-key-/);
});

test('Legacy AI API Keys are imported into the manager and can be deleted safely', () => {
  assert.match(server, /async function ensureLegacyAIKeyEntries\(/);
  assert.match(server, /aiCredentialPath\(provider\)/);
  assert.match(server, /storage:'legacy'/);
  assert.match(server, /legacyProvider:provider/);
  assert.match(server, /entry\.storage==='legacy'\?await readAIKey\(entry\.legacyProvider\)/);
  assert.match(server, /if\(target\?\.storage==='legacy'\)await fs\.rm\(aiCredentialPath\(target\.legacyProvider\)/);
  assert.ok(server.includes('ensureLegacyAIKeyEntries()'));
});


test('AI Base URL accepts local HTTP endpoints while requiring HTTPS for remote providers', () => {
  const start=server.indexOf('function isLocalAIHost(');
  const end=server.indexOf('async function readAIConfig()',start);
  assert.ok(start>=0&&end>start);
  const helpers=server.slice(start,end);
  const AI_PROVIDERS={openai:{baseUrl:'https://api.openai.com/v1',model:'gpt-4.1-mini'},custom:{baseUrl:'',model:''}};
  const detectAIProvider=()=> 'custom';
  const helpersFactory=new Function('AI_PROVIDERS','detectAIProvider',helpers+';return {aiProviderConfig,isLocalAIEndpoint};')(AI_PROVIDERS,detectAIProvider);
  const configFactory=helpersFactory.aiProviderConfig;
  assert.equal(configFactory({baseUrl:'http://localhost:1234'}).baseUrl,'http://localhost:1234/v1');
  assert.equal(configFactory({baseUrl:'http://localhost:1234'}).baseUrl,'http://localhost:1234/v1');
  for(const url of ['http://localhost:11434/v1','http://127.0.0.1:1234/v1','http://192.168.1.20:8000/v1','http://host.docker.internal:11434/v1','https://api.example.com/v1']) assert.equal(configFactory({baseUrl:url}).baseUrl,url);
  for(const url of ['http://example.com/v1','ftp://localhost/model','not-a-url']) assert.throws(()=>configFactory({baseUrl:url}));
  assert.equal(helpersFactory.isLocalAIEndpoint('http://localhost:11434/v1'),true);
  assert.equal(helpersFactory.isLocalAIEndpoint('https://api.example.com/v1'),false);
  assert.match(server,/if\(isLocalAIEndpoint\(config\.baseUrl\)\)return \{entry:null,apiKey:''\}/);
  assert.ok(server.includes("apiKey?{Authorization:'Bearer '+apiKey}:{}"));
  assert.ok(server.includes('item.provider===config.provider||item.baseUrl===config.baseUrl'));
});

test('AI and Tunnel keys use dedicated inputs and save actions', () => {
  assert.equal((ui.match(/id=\"aiActivityApiKey\"/g)||[]).length,1);
  assert.doesNotMatch(ui,/id=\"sharedApiKey\"/);
  assert.doesNotMatch(ui,/Shared API Key/);
  assert.ok(ui.indexOf('id=\"aiActivityApiKey\"')<ui.indexOf('id=\"aiKeyEntries\"'));
  assert.match(ui,/id=\"saveAIKey\"/);
  assert.match(ui,/id=\"newTunnelKey\"/);
  assert.match(ui,/id=\"defaultTunnelKey\"/);
  assert.match(ui,/apiKey=\$\('#newTunnelKey'\)\.value\.trim\(\)/);
  assert.match(ui,/\$\('#saveKey'\)\.onclick[\s\S]{0,200}#defaultTunnelKey/);
  assert.doesNotMatch(ui,/id=\"(?:apiKey|aiModelKey)\"/);
});

test('Saving AI provider settings does not clear Live Log activity history', () => {
  const baseHandler=ui.slice(ui.indexOf("$('#saveAIBaseUrl').onclick"),ui.indexOf("$('#saveAIConfig').onclick"));
  const configHandler=ui.slice(ui.indexOf("$('#saveAIConfig').onclick"),ui.indexOf("$('#addAIKey').onclick"));
  assert.doesNotMatch(baseHandler,/aiActivityHistory\s*=\s*\[\]/);
  assert.doesNotMatch(configHandler,/aiActivityHistory\s*=\s*\[\]/);
  assert.match(server,/const LOG_CLEAR_FILE=path\.join\(STORE,'live-log-cleared-at\.json'\)/);
  assert.match(server,/items\.filter\(item=>!clearedAt\|\|Date\.parse\(item\.at\)>clearedAt\)/);
});

test('LM Studio URLs normalize to OpenAI-compatible v1 endpoints', () => {
  assert.match(server,/lmstudio:\{name:'LM Studio',baseUrl:'http:\/\/localhost:1234\/v1'/);
  assert.ok(server.includes("if(parsed.port==='1234'&&isLocalAIHost(host))return 'lmstudio';"));
  assert.match(server,/if\(localHttp&&\(!parsed\.pathname\|\|parsed\.pathname==='\/'\)\)\{parsed\.pathname='\/v1'/);
  assert.match(server,/baseUrl\+'\/models'/);
  assert.match(server,/config\.baseUrl\+'\/chat\/completions'/);
  assert.match(ui,/LM Studio \(localhost:1234\)/);
});

test('LM Studio model discovery calls /v1/models and forwards a saved API key', async () => {
  const start=server.indexOf('async function discoverAIModels(');
  const end=server.indexOf('function aiProviderError',start);
  assert.ok(start>=0&&end>start);
  const discover=new Function('fetch','AbortSignal',server.slice(start,end)+';return discoverAIModels');
  let called;
  const fetchMock=async (url,options)=>{called={url,options};return {ok:true,json:async()=>({data:[{id:'qwen/qwen3-8b'},{id:'llama-3.2-3b'}]})};};
  const models=await discover(fetchMock,AbortSignal)('http://localhost:1234/v1','lmstudio','lm-studio-test-key');
  assert.equal(called.url,'http://localhost:1234/v1/models');
  assert.equal(called.options.headers.Authorization,'Bearer lm-studio-test-key');
  assert.deepEqual(models,['llama-3.2-3b','qwen/qwen3-8b']);
});

test('AI connection status is displayed beside the model selector and key management is grouped', () => {
  const start=ui.indexOf('id="aiModelHeading"');
  const end=ui.indexOf('</section>',start);
  const modelPanel=ui.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.ok(modelPanel.includes('id="aiModelName"'));
  assert.ok(modelPanel.includes('id="aiModelHelp"'));
  assert.ok(modelPanel.includes('id="saveAIConfig"'));
  assert.match(ui, /modelHelp\.textContent=d\.configured\?/);
  assert.match(ui, /<details class="ai-key-manager">/);
  assert.equal((ui.match(/id="aiActivityApiKey"/g)||[]).length,1);
});

test('Saved AI API Keys can be stopped without deleting them', () => {
  assert.match(ui, /stop\.textContent='Stop'/);
  assert.match(ui, /stop\.hidden=item\.id!==activeKeyId/);
  assert.match(ui, /api\('\/api\/ai\/keys\/stop',\{id:item\.id\}\)/);
  assert.match(server, /req\.url==='\/api\/ai\/keys\/stop'/);
  assert.match(server, /if\(state\.activeKeyId===b\.id\)state\.activeKeyId=''/);
  assert.match(server, /if\(state\.keys\.length\)return null/);
});
