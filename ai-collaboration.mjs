import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

function validateEndpoint(baseUrl) {
  let url;
  try { url = new URL(String(baseUrl || '').trim()); } catch { throw Error('Invalid AI Base URL'); }
  const host = url.hostname.toLowerCase();
  const local = host === 'localhost' || host === '::1' || host.startsWith('127.') ||
    /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local');
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) {
    throw Error('Remote AI providers must use HTTPS; HTTP is allowed only for local/private endpoints.');
  }
  return url.toString().replace(/\/+$/, '');
}
const providerFor = baseUrl => { const host=new URL(baseUrl).hostname; return host==='generativelanguage.googleapis.com'?'gemini':host==='api.anthropic.com'?'anthropic':'openai-compatible'; };
async function readStore(file) {
  try {
    const value = JSON.parse(await fs.readFile(file, 'utf8'));
    return Array.isArray(value.agents) ? value : {agents: []};
  } catch (error) {
    if (error.code === 'ENOENT') return {agents: []};
    throw error;
  }
}
export function createAICollaboration({file, resolveKey}) {
  async function save(agents) {
    await fs.mkdir(path.dirname(file), {recursive:true});
    const tmp = file + '.tmp-' + process.pid;
    await fs.writeFile(tmp, JSON.stringify({agents, updatedAt:new Date().toISOString()}, null, 2), {encoding:'utf8', mode:0o600});
    await fs.rename(tmp, file);
  }
  async function list() {
    const {agents} = await readStore(file);
    return agents.map(({id,name,baseUrl,model,keyId,createdAt})=>({id,name,baseUrl,model,keyConfigured:!!keyId,createdAt}));
  }
  async function add(input) {
    const name=String(input.name||'').trim().slice(0,60);
    const model=String(input.model||'').trim().slice(0,160);
    const baseUrl=validateEndpoint(input.baseUrl);
    const keyId=String(input.keyId||'');
    if (!name || !model) throw Error('Agent name and model are required');
    if (!/^([a-f0-9-]{36})?$/i.test(keyId)) throw Error('Invalid API Key reference');
    const state=await readStore(file);
    if(state.agents.length>=8) throw Error('A maximum of 8 AI models can join one collaboration');
    const item={id:randomUUID(),name,baseUrl,model,keyId,createdAt:new Date().toISOString()};
    state.agents.push(item); await save(state.agents);
    return {id:item.id,name:item.name,baseUrl:item.baseUrl,model:item.model,keyConfigured:!!keyId,createdAt:item.createdAt};
  }
  async function remove(id) {
    const state=await readStore(file), removed=state.agents.find(item=>item.id===id), next=state.agents.filter(item=>item.id!==id);
    if(!removed) return null;
    await save(next); return {deleted:true,keyId:removed.keyId||''};
  }
  async function callAgent(agent, prompt, signal) {
    const provider=providerFor(agent.baseUrl), apiKey=agent.keyId?await resolveKey(agent.keyId):'';
    if(agent.keyId&&!apiKey) throw Error('The selected API Key is unavailable');
    const userContent=prompt;
    const gemini=provider==='gemini';
    const url=gemini?agent.baseUrl+'/models/'+encodeURIComponent(agent.model)+':generateContent':provider==='anthropic'?agent.baseUrl+'/messages':agent.baseUrl+'/chat/completions';
    const anthropic=provider==='anthropic';
    const body=gemini?{contents:[{role:'user',parts:[{text:userContent}]}]}:anthropic?{model:agent.model,messages:[{role:'user',content:userContent}],max_tokens:4096}:{model:agent.model,messages:[{role:'user',content:userContent}]};
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(gemini?{'x-goog-api-key':apiKey}:anthropic?{'x-api-key':apiKey,'anthropic-version':'2023-06-01'}:(apiKey?{Authorization:'Bearer '+apiKey}:{}))},body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000)});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok) throw Error(String(payload?.error?.message||payload?.error||('HTTP '+response.status)).slice(0,220));
    const text=gemini?payload.candidates?.[0]?.content?.parts?.map(part=>part.text||'').join(''):anthropic?payload.content?.map(part=>part.text||'').join(''):payload.choices?.[0]?.message?.content;
    if(!String(text||'').trim()) throw Error('Empty model response');
    return String(text).slice(0,5000);
  }
  async function collaborate(input) {
    const prompt=String(input.prompt||'').trim();
    if(!prompt||prompt.length>12000) throw Error('Enter a request (maximum 12,000 characters)');
    const {agents}=await readStore(file);
    if(agents.length<2) throw Error('Add at least two AI models before starting a collaboration');
    const transcript=[];
    for(let index=0;index<Math.min(2,agents.length);index++){
      const agent=agents[index];
      try{
        const content=await callAgent(agent,prompt);
        const item={agentId:agent.id,name:agent.name,model:agent.model,round:index+1,status:'success',content};
        transcript.push(item);
      }catch(error){
        transcript.push({agentId:agent.id,name:agent.name,model:agent.model,round:index+1,status:'error',error:String(error.message||error).slice(0,240)});
      }
    }
    return {ok:transcript.some(x=>x.status==='success'),rounds:transcript.length,transcript,completedAt:new Date().toISOString()};
  }
  const rooms=new Map();
  function roomView(room){return {id:room.id,messages:room.messages,processing:room.processing,queued:room.queue.length,stopped:!!room.stopped,updatedAt:room.updatedAt};}
  async function pumpRoom(room){
    if(room.processing)return;
    room.processing=true;room.stopped=false;room.abortController=new AbortController();room.updatedAt=new Date().toISOString();
    const signal=room.abortController.signal;
    try{
      while(room.queue.length&&!signal.aborted){
        const task=room.queue.shift();
        const agents=(await readStore(file)).agents.filter(agent=>agent.enabled!==false).slice(0,2);
        if(!agents.length){room.messages.push({id:randomUUID(),sender:'ระบบ',model:'Tunnel Dashboard',round:0,status:'error',content:'กรุณาเพิ่ม AI อย่างน้อย 1 ตัวก่อนส่งข้อความ',createdAt:new Date().toISOString()});break;}
        for(let index=0;index<agents.length;index++){
          if(signal.aborted)break;
          const agent=agents[index];
          try{
            const content=await callAgent(agent,task.content,signal);
            if(signal.aborted)break;
            room.messages.push({id:randomUUID(),sender:agent.name,agentId:agent.id,model:agent.model,round:index+1,status:'success',content,createdAt:new Date().toISOString()});
          }catch(error){
            if(signal.aborted||error?.name==='AbortError')break;
            room.messages.push({id:randomUUID(),sender:agent.name,agentId:agent.id,model:agent.model,round:index+1,status:'error',content:String(error.message||error).slice(0,240),createdAt:new Date().toISOString()});
          }
          room.updatedAt=new Date().toISOString();
        }
      }
    }finally{room.processing=false;room.abortController=null;room.updatedAt=new Date().toISOString();if(room.queue.length&&!room.stopped)void pumpRoom(room);}
  }
  async function createRoom(input){
    const prompt=String(input.prompt||'').trim();
    if(!prompt||prompt.length>12000)throw Error('Enter a message (maximum 12,000 characters)');
    const {agents}=await readStore(file);if(!agents.some(agent=>agent.enabled!==false))throw Error('Activate at least one AI model before opening a room');
    const room={id:randomUUID(),messages:[{id:randomUUID(),sender:'คุณ',model:'ผู้ใช้',round:0,status:'success',content:prompt,createdAt:new Date().toISOString()}],queue:[],processing:false,stopped:false,updatedAt:new Date().toISOString()};
    room.queue.push({content:prompt});rooms.set(room.id,room);void pumpRoom(room);return roomView(room);
  }
  async function sendRoomMessage(id,input){
    const room=rooms.get(id);if(!room)throw Error('Chat room not found or server restarted');
    const content=String(input.content||'').trim();if(!content||content.length>12000)throw Error('Enter a message (maximum 12,000 characters)');
    room.messages.push({id:randomUUID(),sender:'คุณ',model:'ผู้ใช้',round:0,status:'success',content,createdAt:new Date().toISOString()});
    room.queue.push({content});room.updatedAt=new Date().toISOString();void pumpRoom(room);return roomView(room);
  }
  function stopRoom(id){const room=rooms.get(id);if(!room)return null;room.queue.length=0;room.stopped=true;if(room.abortController)room.abortController.abort();room.updatedAt=new Date().toISOString();return roomView(room);}  function getRoom(id){const room=rooms.get(id);return room?roomView(room):null;}
  return {list,add,remove,collaborate,createRoom,sendRoomMessage,getRoom,stopRoom};
}
