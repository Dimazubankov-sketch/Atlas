import app from '../dist/server/index.js'
import assert from 'node:assert/strict'
const objects=new Map(),env={BUCKET:{get:async k=>objects.get(k),put:async(k,v)=>{objects.set(k,{etag:crypto.randomUUID(),json:async()=>JSON.parse(v)});return true}}}
function client(){
 let cookie='',id=''
 return async (path,body,status=200,method=body?'POST':'GET')=>{
 const res=await app.fetch(new Request('https://example.org/workspace-api'+path,{method,body:JSON.stringify(body),headers:{Origin:'https://example.org','Content-Type':'application/json',cookie,'X-Atlas-User':id}}),env)
 const json=await res.json()
 assert.equal(res.status,status,path+JSON.stringify(json).slice(0,120))
 if(res.headers.has('set-cookie')){cookie=res.headers.get('set-cookie').split(';')[0];id=json.user?.id||''}
 return json
 }
}
const a=client(),b=client(),creds={username:'one',password:crypto.randomUUID(),phone:'+70000000000',code:'000000'}
await a('/register',creds)
await b('/register',{...creds,username:'two'})
const {project:p}=await a('/projects',{name:'Test',visibility:'private'})
assert.equal((await b('/feed')).length,0)
await b('/projects/'+p.id,undefined,400)
await a('/projects/'+p.id,{name:p.name,visibility:'public'},200,'PATCH')
assert.equal((await b('/like',{id:p.id,active:true}))[0].count,1)
await b('/like',{id:p.id,active:true})
assert.equal((await a('/feed'))[0].count,1)
await a('/logout',{})
await a('/projects',undefined,401)
await a('/login',{...creds,password:'bad-password'},401)
await a('/login',creds)
assert.equal((await a('/projects')).projects[0].id,p.id)
console.log('OK: registration, isolation, visibility, reactions, logout, login')
