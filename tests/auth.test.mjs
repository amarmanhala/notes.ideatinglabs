import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
const built=await build({stdin:{contents:"export { ownerId, normalizeEmail } from './worker/auth';export * from './src/accountStorage';",resolveDir:process.cwd()},bundle:true,platform:'browser',external:['node:*'],format:'esm',write:false})
const {ownerId,normalizeEmail,accountStorage}=await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)
const user={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}
test('ownership is stable per verified user and separate between accounts',async()=>{
 const a=await ownerId(user.id)
 assert.match(a,/^[a-f0-9]{64}$/)
 assert.equal(await ownerId(user.id),a)
 assert.notEqual(await ownerId('bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb'),a)
})
test('email validation normalizes manually managed addresses and rejects invalid input',()=>{
 assert.equal(normalizeEmail(' A@Example.test '),'a@example.test')
 for(const input of [null,'not an email','a@b','a\nb@example.test'])assert.throws(()=>normalizeEmail(input),e=>e.status===400)
})
test('account storage isolates drafts, revisions and backups and preserves anonymous drafts',()=>{
 const map=new Map([['notes.writing.v1','anonymous']])
 const storage={get length(){return map.size},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),clear:()=>map.clear()}
 const a=accountStorage(storage,user.id), b=accountStorage(storage,'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb')
 for(const key of ['notes.writing.v1','revisions','backups'])a.setItem(key,'draft A')
 assert.equal(b.getItem('notes.writing.v1'),null)
 b.setItem('notes.writing.v1','draft B')
 assert.equal(accountStorage(storage,user.id).getItem('notes.writing.v1'),'draft A')
 assert.equal(a.length,3);assert.equal(a.key(0),'notes.writing.v1')
 a.clear()
 assert.equal(a.length,0);assert.equal(b.getItem('notes.writing.v1'),'draft B');assert.equal(storage.getItem('notes.writing.v1'),'anonymous')
})
