import test from 'node:test';
import assert from 'node:assert/strict';
import {readWebhookBody} from '../request-body.ts';
function request(chunks,headers={}){return new Request('http://offline.invalid',{method:'POST',headers,duplex:'half',body:new ReadableStream({start(c){for(const v of chunks)c.enqueue(new TextEncoder().encode(v));c.close()}})})}
test('bounded reader retains exact valid signed JSON',async()=>{const r=await readWebhookBody(request(['{"type":','"email.received"}']),100);assert.deepEqual(r,{ok:true,body:'{"type":"email.received"}'})});
test('declared oversized body is rejected before parsing',async()=>{assert.deepEqual(await readWebhookBody(request(['{}'],{'content-length':'101'}),100),{ok:false,status:413})});
test('chunked body without Content-Length obeys byte limit',async()=>{assert.deepEqual(await readWebhookBody(request(['a'.repeat(60),'b'.repeat(41)]),100),{ok:false,status:413})});
test('understated Content-Length cannot bypass byte limit',async()=>{assert.deepEqual(await readWebhookBody(request(['a'.repeat(101)],{'content-length':'2'}),100),{ok:false,status:413})});
test('limit is bytes, not unicode character count',async()=>{assert.deepEqual(await readWebhookBody(request(['😀'.repeat(26)]),100),{ok:false,status:413})});
test('exact size boundary is accepted',async()=>{assert.equal((await readWebhookBody(request(['a'.repeat(100)]),100)).ok,true)});
test('empty request body is accepted as empty for later signature validation',async()=>{assert.deepEqual(await readWebhookBody(new Request('http://offline.invalid',{method:'POST'}),100),{ok:true,body:''})});
test('invalid length header is rejected',async()=>{assert.deepEqual(await readWebhookBody(request(['{}'],{'content-length':'invalid'}),100),{ok:false,status:400})});
