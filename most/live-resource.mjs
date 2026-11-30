// Read-only measurements for the direct session. Never starts a conversation or a model turn.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { codexResources } from './codex-resource.mjs'
import { createCodexAccounts } from './codex-accounts.mjs'

const clients=new Map()
export function codexThreadId(saved) {
  return saved.localSessions?.['codex:'+(saved.currentTask?.task_id||'')] ||
    saved.conversation?.sessions?.codex?.id || saved.localSessions?.codex || null
}

export async function liveResource(repo,{read=readFile,resources=codexResources,cache=clients,accounts=createCodexAccounts}={}) {
  // '.ally-data' — историческое имя папки, живые данные.
  const file=process.env.DZHINNI_ENGINE_DATA?join(process.env.DZHINNI_ENGINE_DATA,'engine.json'):join(repo,'projects/dzhinni/most/.ally-data/engine.json')
  const saved=JSON.parse(await read(file,'utf8').catch(error=>{if(error.code==='ENOENT')return '{}';throw error}))
  const executor=saved.directExecutor || null
  const threadId=executor==='codex' ? codexThreadId(saved) : saved.localSessions?.[executor+':'+(saved.currentTask?.task_id||'')] || saved.localSessions?.[executor] || null
  if(executor!=='codex' || !threadId) return {executor,threadId,contexts:[],limits:[],contextError:'Сессия ещё не выбрана.'}
  const env=accounts({storage:dirname(file),repo}).activeEnv()
  const home=env.CODEX_HOME || null
  let client=cache.get(repo)
  if(client && client.home!==home) {
    clearTimeout(client.idle)
    client.reader.close()
    cache.delete(repo)
    client=null
  }
  if(!client) {
    client={threadId,home};client.reader=resources({repo,env,getThread:()=>client.threadId});cache.set(repo,client)
  }
  client.threadId=threadId;await client.reader.refresh();client.reader.pause()
  clearTimeout(client.idle)
  client.idle=setTimeout(()=>{client.reader.close();if(cache.get(repo)===client)cache.delete(repo)},90000);client.idle.unref?.()
  const value=client.reader.status()
  // A cached footprint from an older conversation must never be attributed to the new one.
  return {...value,executor,threadId,contexts:(value.contexts||[]).filter(row=>row.threadId===threadId)}
}
