'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const fail = (status, message, data) => Object.assign(new Error(message), {status, data});
const deferred = () => {let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b;}); return {promise, resolve, reject};};
const tick = () => new Promise(resolve => setImmediate(resolve));
const DRAFT = 'practice-quiz:paper', ROUGH = DRAFT + ':rough:CS-1', ANNOTATION = DRAFT + ':annotation:CS-1', ATTEMPT = DRAFT + ':attempt';

class Server {
  constructor() {this.accounts = new Map(); this.offline = false; this.calls = []; this.beforePut = null; this.afterPut = null; this.rejectWrite = null; this.pageSize = 2; this.normalize = null; this.validate = null; this.beforeGet = null;}
  account(uid) {if (!this.accounts.has(uid)) this.accounts.set(uid, {cursor:0, records:new Map()}); return this.accounts.get(uid);}
  record(uid, key) {return clone(this.account(uid).records.get(key) || {key, value:null, revision:0, deleted:true});}
  commit(uid, key, value) {const account=this.account(uid), record={key, value, revision:++account.cursor, deleted:value===null, updatedAt:Date.now()}; account.records.set(key,record); return clone(record);}
  async request(uid, address, options={}) {
    this.calls.push({uid, address, method:options.method || 'GET', body:clone(options.body)});
    if (this.offline) throw new TypeError('Network unavailable');
    const url = new URL(address, 'https://quiz.example');
    if (address.startsWith('/api/reset-attempts')) {for (const record of [...this.account(uid).records.values()]) if (record.key.endsWith(':attempt') && !record.deleted) this.commit(uid,record.key,null);return {saved:true};}
    if ((options.method || 'GET') === 'GET') {
      if (url.searchParams.has('key')) {const key=url.searchParams.get('key');if(this.beforeGet)await this.beforeGet(uid,key);return this.record(uid,key);}
      assert.equal(url.searchParams.has('since'),true,'Manifest calls use the backend since cursor contract');
      const since=Number(url.searchParams.get('since')), all=[...this.account(uid).records.values()].filter(record=>record.revision>since).sort((a,b)=>a.revision-b.revision), selected=all.slice(0,this.pageSize);
      return {records:selected.map(({value,...metadata})=>clone(metadata)), cursor:selected.at(-1)?.revision??since, hasMore:all.length>selected.length};
    }
    if (options.method === 'POST' && options.body?.validateOnly) {if(this.validate)await this.validate(options.body);return {key:options.body.key,value:this.normalize?this.normalize(options.body.key,options.body.value):options.body.value};}
    assert.equal(options.method,'PUT');
    if (this.rejectWrite) throw this.rejectWrite;
    const body=options.body;
    if (this.beforePut) await this.beforePut(uid,clone(body));
    const current=this.record(uid,body.key);
    if (current.revision !== body.baseRevision) throw fail(409,'Changed on another device',{record:current});
    const record=this.commit(uid,body.key,this.normalize ? this.normalize(body.key,body.value) : body.value);
    if (this.afterPut) await this.afterPut(uid,clone(body),clone(record));
    return record;
  }
}
function memoryCache() {const values=new Map();return {values,async read(uid){return clone(values.get(uid));},async write(uid,value){values.set(uid,clone(value));}};}
function fakeIndexedDB() {
  const stores=new Map();let failNext=false;
  const db={createObjectStore(name){stores.set(name,new Map());},transaction(name){const transaction={objectStore(){return {get(key){const request={};queueMicrotask(()=>{request.result=clone(stores.get(name).get(key));transaction.oncomplete?.();});return request;},put(value,key){const request={};queueMicrotask(()=>{if(failNext){failNext=false;transaction.error=Error('Quota exceeded');transaction.onabort?.();return;}stores.get(name).set(key,clone(value));request.result=key;transaction.oncomplete?.();});return request;}};}};return transaction;}};
  return {open(){const request={result:db};queueMicrotask(()=>{if(!stores.size)request.onupgradeneeded?.();request.onsuccess?.();});return request;},fail(){failNext=true;}};
}

(async()=>{
  const root=path.resolve(__dirname,'..'), load=async relative=>import('data:text/javascript;base64,'+Buffer.from((await fs.readFile(path.join(root,relative),'utf8')).replace("from './lru.mjs'",`from '${require('node:url').pathToFileURL(path.join(root,'cloud/client/lru.mjs')).href}'`)).toString('base64'));
  const {createCloudSync}=await load('cloud/client/sync.js'), {createAccountCache}=await load('cloud/client/cache.js');
  const devices=[];
  const device=(uid,server,cache=memoryCache(),options={})=>{const events=[], changes=[];const api=createCloudSync({uid,request:(...args)=>server.request(uid,...args),cache,delay:60_000,notify:event=>events.push(clone(event)),remote:event=>changes.push(clone(event)),...options});devices.push(api);return {api,events,changes,cache};};
  try {
    // Opening a paper from Home reuses its session. The first full scan can
    // establish absence, but an unknown existing draft must arrive before play.
    const navServer = new Server(), practice = DRAFT + ':practice';
    navServer.commit('nav', practice, 'saved practice');
    const draftRead = deferred(), checkEmpty = deferred();
    const nav = device('nav', navServer, memoryCache(), {
      startupKeys: ['practice-quiz:theme', ATTEMPT, practice + ':attempt'],
      homeDrafts: [DRAFT, practice], shouldHydrate: key => key.endsWith(':attempt'),
      request: async (address, options) => {
        const key = new URL(address, 'https://quiz.example').searchParams.get('key');
        if (key === practice) await draftRead.promise;
        if (key === DRAFT) await checkEmpty.promise;
        return navServer.request('nav', address, options);
      }
    });
    await nav.api.ready();
    await assert.rejects(nav.api.preparePaper('unrelated'), /available/);
    let opened = false;
    const waiting = nav.api.preparePaper('paper:practice').then(() => { opened = true; });
    await tick();
    assert.equal(opened, false, 'Unknown practice draft cannot be replaced by blank inputs');
    const empty = nav.api.preparePaper('paper');
    assert.equal(await Promise.race([empty.then(() => true), tick().then(() => false)]), true, 'Confirmed empty quiz opens without waiting for a server request');
    checkEmpty.resolve(); draftRead.resolve(); await waiting;
    assert.equal(nav.api.storage.getItem(practice), 'saved practice');
    assert.equal(nav.api.storage.getItem(DRAFT), null);
    navServer.commit('nav', practice, 'other device'); await nav.api.refresh();
    assert.equal(nav.api.storage.getItem(practice), 'other device', 'The opened draft stays watched after the Home transition');
    // Native IndexedDB wrapper commits writes and keeps account keys separate.
    const indexed=fakeIndexedDB(), cache=createAccountCache(indexed);
    await cache.write('alice',{uid:'alice',pending:[['raw',' - ']]});await cache.write('bob',{uid:'bob',pending:[]});
    assert.deepEqual(await cache.read('alice'),{uid:'alice',pending:[['raw',' - ']]});assert.equal((await cache.read('bob')).uid,'bob');
    indexed.fail();await assert.rejects(cache.write('alice',{uid:'alice',pending:[]}),/Quota/);assert.equal((await cache.read('alice')).pending.length,1);
    await assert.rejects(createAccountCache(null).read('alice'),/unavailable/);

    const server=new Server(), first=device('alice',server), second=device('alice',server);
    await Promise.all([first.api.ready(),second.api.ready()]);
    assert.equal(first.events.at(-1).state,'synced');
    first.api.storage.setItem(DRAFT,JSON.stringify({answers:{'CS-1':'-'},currentQuestionId:'CS-1',timer:{minutes:180,remainingMs:9000,endsAt:null}}));
    await first.api.flush();await second.api.refresh();
    assert.equal(second.api.storage.getItem(DRAFT),first.api.storage.getItem(DRAFT));assert.equal(second.changes.at(-1).key,DRAFT);
    assert.equal(server.record('alice',DRAFT).revision,1);
    await first.api.ready();assert.equal(first.api.storage.getItem(DRAFT),second.api.storage.getItem(DRAFT),'ready is idempotent and does not reload stale cache');

    // Raw large notes transfer byte-for-byte; values are never parsed/reformatted.
    const drawing='  {"strokes":[],"padding":"'+ 'x'.repeat(3*1024*1024-100)+'"}\n';
    first.api.storage.setItem(ROUGH,drawing);first.api.storage.setItem(ANNOTATION,'{"parts":{"image-0":[]}}');first.api.storage.setItem('practice-quiz:theme','dark');await first.api.flush();await second.api.refresh();
    assert.equal(second.api.storage.getItem(ROUGH),drawing);assert.equal(second.api.storage.getItem(ANNOTATION),'{"parts":{"image-0":[]}}');

    // Offline edits survive a browser reload and do not leak to another user.
    server.offline=true;first.api.storage.setItem(DRAFT,'offline response');await first.api.persistPending();await assert.rejects(first.api.flush(),/Network/);
    assert.equal(first.events.at(-1).state,'offline');first.api.close();
    const reloaded=device('alice',server,first.cache);await reloaded.api.ready();assert.equal(reloaded.api.storage.getItem(DRAFT),'offline response');assert.equal(reloaded.api.pending(),1);
    const foreign=device('bob',server,first.cache);await assert.rejects(foreign.api.ready(),/Network/);assert.equal(foreign.api.storage.length,0,'Alice cached work is never restored for Bob');
    server.offline=false;await reloaded.api.refresh();await reloaded.api.flush();assert.equal(server.record('alice',DRAFT).value,'offline response');
    const bob=device('bob',server,first.cache);await bob.api.ready();assert.equal(bob.api.storage.length,0);bob.api.storage.setItem(DRAFT,'Bob only');await bob.api.flush();assert.equal(server.record('alice',DRAFT).value,'offline response');
    await second.api.refresh();assert.equal(second.api.storage.getItem(DRAFT),'offline response');

    // Conflicting edits remain on each device until an explicit choice.
    second.api.storage.setItem(DRAFT,'second device edit');reloaded.api.storage.setItem(DRAFT,'first device edit');await reloaded.api.flush();await second.api.flush();
    assert.equal(second.api.conflicts().length,1);assert.equal(second.api.storage.getItem(DRAFT),'second device edit');assert.equal(server.record('alice',DRAFT).value,'first device edit');
    await second.api.resolveConflict(DRAFT,'cloud');assert.equal(second.api.storage.getItem(DRAFT),'first device edit');assert.equal(second.api.pending(),0);
    await reloaded.api.refresh();second.api.storage.setItem(DRAFT,'keep this device');reloaded.api.storage.setItem(DRAFT,'another cloud edit');await reloaded.api.flush();await second.api.flush();
    assert.equal(second.api.conflicts().length,1);await second.api.resolveConflict(DRAFT,'device');assert.equal(server.record('alice',DRAFT).value,'keep this device');assert.equal(second.api.pending(),0);

    // An ACK for an older edit never erases a newer answer/ink operation.
    await reloaded.api.refresh();const committed=deferred(),release=deferred();let firstAck=true;
    server.afterPut=async(uid,body)=>{if(uid==='alice'&&body.key===DRAFT&&firstAck){firstAck=false;committed.resolve();await release.promise;}};
    reloaded.api.storage.setItem(DRAFT,'earlier edit');const sending=reloaded.api.flush();await committed.promise;
    reloaded.api.storage.setItem(DRAFT,'newer edit while saving');await reloaded.api.refresh();
    assert.equal(reloaded.api.conflicts().length,0,'Polling our earlier in-flight write creates no false conflict');assert.equal(reloaded.api.storage.getItem(DRAFT),'newer edit while saving');
    release.resolve();await sending;server.afterPut=null;
    assert.equal(server.record('alice',DRAFT).value,'newer edit while saving','flush drains edits queued during an ACK wait');assert.equal(reloaded.api.pending(),0);

    // A real remote edit during the ACK wait still requires a choice.
    const written=deferred(),respond=deferred();let hold=true;server.afterPut=async(uid,body)=>{if(uid==='alice'&&body.key===DRAFT&&hold){hold=false;written.resolve();await respond.promise;}};
    reloaded.api.storage.setItem(DRAFT,'local intent');const racing=reloaded.api.flush();await written.promise;server.commit('alice',DRAFT,'genuine remote edit');await reloaded.api.refresh();
    assert.equal(reloaded.api.conflicts().length,1);respond.resolve();await racing;server.afterPut=null;
    assert.equal(reloaded.api.pending(),1,'An older successful ACK must retain a pending conflict for keep-device resolution');assert.equal(reloaded.api.storage.getItem(DRAFT),'local intent');
    await reloaded.api.resolveConflict(DRAFT,'device');assert.equal(server.record('alice',DRAFT).value,'local intent');

    // Lost successful responses are idempotent when retried using compare-and-set.
    let lose=true;server.afterPut=async()=>{if(lose){lose=false;throw new TypeError('Response lost after commit');}};
    reloaded.api.storage.setItem(DRAFT,'saved but ACK lost');await assert.rejects(reloaded.api.flush(),/Response lost/);server.afterPut=null;await reloaded.api.flush();
    assert.equal(reloaded.api.conflicts().length,0);assert.equal(reloaded.api.pending(),0);assert.equal(server.record('alice',DRAFT).value,'saved but ACK lost');

    // Explicit import validates every entry before writing and never overwrites work.
    const beforeImport=clone(server.calls);await assert.rejects(reloaded.api.importEntries([[ROUGH,'different drawing'],['practice-quiz:new','new']]),/different progress/);assert.equal(server.calls.length,beforeImport.length);assert.equal(reloaded.api.storage.getItem('practice-quiz:new'),null);
    await assert.rejects(reloaded.api.importEntries([['practice-quiz:new','1'],['practice-quiz:new','2']]),/duplicate/);assert.equal(reloaded.api.storage.getItem('practice-quiz:new'),null);
    await assert.rejects(reloaded.api.importEntries([['unrelated','value']]),/invalid/);
    await reloaded.api.importEntries([['practice-quiz:new','imported'],['practice-quiz:theme','dark']]);assert.equal(server.record('alice','practice-quiz:new').value,'imported');

    // Submit does not resolve until the server ACK, and the browser draft is caller-owned.
    const attemptDone=deferred(),allowAttempt=deferred();server.afterPut=async(uid,body)=>{if(body.key===ATTEMPT){attemptDone.resolve();await allowAttempt.promise;}};
    const currentDraft=reloaded.api.storage.getItem(DRAFT);let resolved=false;
    const submission=reloaded.api.submitAttempt('paper',{version:1,answers:{'CS-1':'A'}}).then(result=>{resolved=true;return result;});await attemptDone.promise;await tick();assert.equal(resolved,false);assert.equal(reloaded.api.storage.getItem(DRAFT),currentDraft);
    allowAttempt.resolve();await submission;server.afterPut=null;assert.equal(reloaded.api.storage.getItem(DRAFT),currentDraft,'Only successful runtime Submit clears the draft, never the sync adapter itself');
    assert.deepEqual(await reloaded.api.getAttempt('paper'),{version:1,answers:{'CS-1':'A'}});
    server.offline=true;await assert.rejects(reloaded.api.submitAttempt('paper',{version:1,answers:{'CS-1':'B'}}),/Network/);assert.equal(reloaded.api.storage.getItem(DRAFT),currentDraft);server.offline=false;
    const pendingSubmission=reloaded.api.storage.getItem(ATTEMPT), beforeReviewReads=reloaded.changes.length;
    assert.deepEqual(await reloaded.api.getAttempt('paper'),{version:1,answers:{'CS-1':'A'}},'Saved Review reads confirmed server submission, never an optimistic failed attempt');
    assert.equal(reloaded.api.storage.getItem(ATTEMPT),pendingSubmission,'Reading saved Review preserves the pending new submission');assert.equal(reloaded.api.pending(),1);assert.equal(reloaded.changes.length,beforeReviewReads,'Verified attempt reads emit no recursive remote UI update');await reloaded.api.flush();
    const notesBeforeReset=reloaded.api.storage.getItem(ROUGH);await reloaded.api.resetAttempts();assert.equal(await reloaded.api.getAttempt('paper'),null);assert.equal(reloaded.api.storage.getItem(ROUGH),notesBeforeReset);assert.equal(reloaded.api.storage.getItem(DRAFT),currentDraft);

    // Server regrading changes summary/results bytes without changing retry intent.
    const canonical=device('dave',server);await canonical.api.ready();
    const intent={version:1,quizId:'paper',quizSignature:'verified key',submittedAt:'2026-11-15T10:00:00.000Z',updatedAt:'2026-11-15T10:00:00.000Z',answers:{'CS-1':'A'},reviewFlags:['CS-1'],outOfSyllabus:[],summary:{score:999},results:['untrusted']};
    server.normalize=(key,value)=>{if(!key.endsWith(':attempt')||value===null)return value;const result=JSON.parse(value);result.summary={score:1,maximum:1,percentage:100};result.results=[{outcome:'correct'}];result.quizTitle='Verified paper';return JSON.stringify(result);};
    let dropCanonical=true;server.afterPut=async(uid)=>{if(uid==='dave'&&dropCanonical){dropCanonical=false;throw new TypeError('Canonical ACK lost');}};
    await assert.rejects(canonical.api.submitAttempt('paper',intent),/ACK lost/);server.afterPut=null;await canonical.api.flush();
    assert.equal(canonical.api.pending(),0);assert.equal(canonical.api.conflicts().length,0,'A canonicalized retry with identical answers/identity is not a conflict');assert.equal((await canonical.api.getAttempt('paper')).summary.score,1);
    const nextIntent={...intent,submittedAt:'2026-11-15T11:00:00.000Z',updatedAt:'2026-11-15T11:00:00.000Z',answers:{'CS-1':'B'}};
    server.afterPut=async(uid)=>{if(uid==='dave')throw new TypeError('Next canonical ACK lost');};await assert.rejects(canonical.api.submitAttempt('paper',nextIntent),/ACK lost/);server.afterPut=null;await canonical.api.refresh();assert.equal(canonical.api.pending(),0);assert.equal(canonical.api.conflicts().length,0,'Refresh also recognizes the same server-regraded attempt');server.normalize=null;

    // Pointer locks protect visible ink that has not reached the storage adapter.
    const lockServer=new Server();lockServer.commit('ink',ROUGH,'initial ink');const locked=device('ink',lockServer);await locked.api.ready();const originalRevision=lockServer.record('ink',ROUGH).revision;
    locked.api.beginEdit(ROUGH);assert.equal(locked.api.isEditing(ROUGH),true);assert.equal(locked.api.isEditing(),true);const changesBeforeStroke=locked.changes.length;
    lockServer.commit('ink',ROUGH,'other device ink');await locked.api.refresh();
    assert.equal(locked.api.pending(),0);assert.equal(locked.api.storage.getItem(ROUGH),'initial ink');assert.equal(locked.changes.length,changesBeforeStroke,'An active unsaved stroke is never repainted by a remote note');assert.equal(locked.api.conflicts().length,1);
    assert.equal(new Map(locked.cache.values.get('ink').revisions).get(ROUGH),originalRevision,'A locked note keeps its pre-stroke compare-and-set revision');
    await assert.rejects(locked.api.resolveConflict(ROUGH,'cloud'),/Finish drawing/);
    locked.api.storage.setItem(ROUGH,'initial ink plus active stroke');locked.api.endEdit(ROUGH);assert.equal(locked.api.isEditing(),false);await locked.api.flush();assert.equal(lockServer.record('ink',ROUGH).value,'other device ink');
    await locked.api.resolveConflict(ROUGH,'device');assert.equal(lockServer.record('ink',ROUGH).value,'initial ink plus active stroke');
    locked.api.beginEdit(ROUGH);lockServer.commit('ink',ROUGH,'keep cloud ink');await locked.api.refresh();locked.api.endEdit(ROUGH);await locked.api.resolveConflict(ROUGH,'cloud');assert.equal(locked.api.storage.getItem(ROUGH),'keep cloud ink');
    locked.api.beginEdit(ROUGH);locked.api.beginEdit(ANNOTATION);locked.api.endEdit(ROUGH);assert.equal(locked.api.isEditing(),true);locked.api.endEdit(ANNOTATION);

    // Scope hydration skips note payloads on Home and rescans metadata on new pages.
    const scopeServer=new Server(),OTHER_NOTE='practice-quiz:other:rough:Q1';scopeServer.commit('scoped',DRAFT,'draft');scopeServer.commit('scoped',ROUGH,'paper ink');scopeServer.commit('scoped',OTHER_NOTE,'other paper ink');scopeServer.commit('scoped','practice-quiz:theme','light');
    const isNote=key=>key.includes(':rough:')||key.includes(':annotation:');
    const home=device('scoped',scopeServer,memoryCache(),{shouldHydrate:key=>!isNote(key)});await home.api.ready();
    assert.equal(home.api.storage.getItem(DRAFT),'draft');assert.equal(home.api.storage.getItem(ROUGH),null);assert.equal(home.api.storage.getItem(OTHER_NOTE),null);
    const noteReads=scopeServer.calls.filter(call=>call.method==='GET'&&new URL(call.address,'https://quiz.example').searchParams.get('key')?.includes(':rough:'));assert.equal(noteReads.length,0,'Home downloads metadata, not drawing payloads');
    assert.equal(new Map(home.cache.values.get('scoped').revisions).has(ROUGH),false,'Skipped payload revisions are not marked as hydrated');
    const previousCursor=home.cache.values.get('scoped').cursor;assert.ok(previousCursor>scopeServer.record('scoped',OTHER_NOTE).revision);
    const scoped=device('scoped',scopeServer,home.cache,{shouldHydrate:key=>!isNote(key)||key.startsWith('practice-quiz:other:')});await scoped.api.ready();
    assert.equal(scoped.api.storage.getItem(OTHER_NOTE),'other paper ink','A prior high cached cursor cannot hide a newly opened quiz note');assert.equal(scoped.api.storage.getItem(ROUGH),null);
    const scopedInitial=scopeServer.calls.filter(call=>call.method==='GET'&&call.address.includes('since='));assert.ok(scopedInitial.filter(call=>call.address.endsWith('since=0')).length>=2);
    const pendingCache=memoryCache(),base=scopeServer.record('scoped',ROUGH).revision;pendingCache.values.set('scoped',{version:1,uid:'scoped',values:[[ROUGH,'offline other paper ink']],revisions:[[ROUGH,base]],pending:[[ROUGH,{value:'offline other paper ink',baseRevision:base,sequence:1}]],cursor:previousCursor,sequence:1});
    const pendingScoped=device('scoped',scopeServer,pendingCache,{shouldHydrate:key=>!isNote(key)});await pendingScoped.api.ready();await pendingScoped.api.flush();assert.equal(scopeServer.record('scoped',ROUGH).value,'offline other paper ink','Pending out-of-scope edits are reconciled and synced rather than discarded');

    // Bounded parallel reads improve bootstrap but retain revision application order.
    const parallelServer=new Server();parallelServer.pageSize=100;for(let index=0;index<9;index++)parallelServer.commit('parallel',`practice-quiz:paper-${index}`,'draft '+index);
    let activeReads=0,maxReads=0;parallelServer.beforeGet=async()=>{maxReads=Math.max(maxReads,++activeReads);await tick();activeReads--;};const parallel=device('parallel',parallelServer);await parallel.api.ready();
    assert.ok(maxReads>1&&maxReads<=4,'Hydration uses at most four concurrent payload reads');assert.deepEqual(parallel.changes.map(record=>record.revision),[1,2,3,4,5,6,7,8,9]);

    // Slow imported note uploads never hold the restored quiz behind the gate.
    const startupServer=new Server(),startupCache=memoryCache(),uploadStarted=deferred(),allowUpload=deferred();
    const startupBase=startupServer.commit('startup',ROUGH,'older cloud ink').revision;
    startupCache.values.set('startup',{version:1,uid:'startup',values:[[DRAFT,'cached draft'],[ROUGH,'pending imported ink']],revisions:[[ROUGH,startupBase]],pending:[[ROUGH,{value:'pending imported ink',baseRevision:startupBase,sequence:1}]],cursor:0,sequence:1});
    startupServer.beforePut=async()=>{uploadStarted.resolve();await allowUpload.promise;};
    const startup=device('startup',startupServer,startupCache,{shouldHydrate:key=>!isNote(key)});await startup.api.ready();await uploadStarted.promise;
    assert.equal(startup.api.storage.getItem(ROUGH),'pending imported ink');assert.equal(startup.api.pending(),1,'ready restores the outbox without waiting for slow upload ACKs');
    assert.equal(startupServer.calls.filter(call=>new URL(call.address,'https://quiz.example').searchParams.get('key')===ROUGH).length,0,'Initial scoped refresh skips even pending note payload downloads');
    let startupSubmitted=false;const startupSubmission=startup.api.submitAttempt('paper',{version:1,answers:{'CS-1':'A'}}).then(()=>{startupSubmitted=true;});
    await tick();assert.equal(startupSubmitted,false,'Submit still waits for its ACK while a background outbox flush is active');assert.equal(startup.api.storage.getItem(DRAFT),'cached draft');
    assert.equal(await startup.api.persistPending(),true);await startup.api.prepareToLeave();assert.equal(startup.api.pending(),2,'A durable cached import can navigate without waiting for background uploads');assert.equal(startup.api.hasUncachedChanges(),false);
    allowUpload.resolve();await startupSubmission;await startup.api.flush();assert.equal(startupServer.record('startup',ROUGH).value,'pending imported ink');assert.equal(startupSubmitted,true);

    // Lazy drawing hydration confirms only the requested page, dedupes and watches it.
    const lazyServer=new Server(),lazyCache=memoryCache();lazyServer.commit('lazy',ROUGH,'cloud page');lazyServer.commit('lazy',ANNOTATION,'cloud annotations');lazyServer.commit('lazy',OTHER_NOTE,'unopened page');
    lazyCache.values.set('lazy',{version:1,uid:'lazy',values:[[ROUGH,'stale cached page']],revisions:[[ROUGH,0]],pending:[],cursor:0,sequence:0});
    const lazy=device('lazy',lazyServer,lazyCache,{shouldHydrate:()=>false});await lazy.api.ready();assert.equal(lazy.api.isHydrated(ROUGH),false);assert.equal(lazy.api.storage.getItem(ROUGH),'stale cached page');
    await Promise.all([lazy.api.ensureKeys([ROUGH,ROUGH]),lazy.api.ensureKeys([ROUGH])]);
    assert.equal(lazy.api.storage.getItem(ROUGH),'cloud page');assert.equal(lazy.api.isHydrated(ROUGH),true);assert.equal(lazy.changes.at(-1).key,ROUGH);
    const lazyGets=()=>lazyServer.calls.filter(call=>new URL(call.address,'https://quiz.example').searchParams.get('key')===ROUGH).length;
    assert.equal(lazyGets(),1,'Concurrent page openings share one confirmed read');await lazy.api.ensureKeys([ROUGH]);assert.equal(lazyGets(),1,'Already-confirmed pages do not refetch on every render');
    const missing='practice-quiz:paper:rough:missing';await lazy.api.ensureKeys([missing]);await lazy.api.ensureKeys([missing]);assert.equal(lazy.api.isHydrated(missing),true);
    assert.equal(lazyServer.calls.filter(call=>new URL(call.address,'https://quiz.example').searchParams.get('key')===missing).length,1,'Missing pages are also confirmed once');
    lazyServer.commit('lazy',ROUGH,'remote update after opening');await lazy.api.refresh();assert.equal(lazy.api.storage.getItem(ROUGH),'remote update after opening','Ensured pages remain watched despite the initial hydration scope');assert.equal(lazy.api.storage.getItem(OTHER_NOTE),null);
    lazyServer.offline=true;const beforeLazy=lazy.api.entries();await assert.rejects(lazy.api.ensureKeys([ANNOTATION]),/Network/);assert.deepEqual(lazy.api.entries(),beforeLazy);assert.equal(lazy.api.isHydrated(ANNOTATION),false);
    lazyServer.offline=false;await lazy.api.ensureKeys([ANNOTATION]);assert.equal(lazy.api.storage.getItem(ANNOTATION),'cloud annotations','Failed page loads can be retried');
    lazy.api.beginEdit(OTHER_NOTE);await lazy.api.ensureKeys([OTHER_NOTE]);assert.equal(lazy.api.storage.getItem(OTHER_NOTE),null);assert.equal(lazy.api.conflicts().length,1,'A lazy response cannot repaint an active pointer stroke');lazy.api.endEdit(OTHER_NOTE);await lazy.api.resolveConflict(OTHER_NOTE,'cloud');assert.equal(lazy.api.storage.getItem(OTHER_NOTE),'unopened page');
    const lazyBulkKeys=Array.from({length:9},(_,index)=>`practice-quiz:paper:rough:bulk-${index}`);for(const key of lazyBulkKeys)lazyServer.commit('lazy',key,'bulk ink');
    let lazyActive=0,lazyMaximum=0;lazyServer.beforeGet=async()=>{lazyMaximum=Math.max(lazyMaximum,++lazyActive);await tick();lazyActive--;};await lazy.api.ensureKeys(lazyBulkKeys);lazyServer.beforeGet=null;assert.ok(lazyMaximum>1&&lazyMaximum<=4,'A group of lazy page reads stays bounded to four requests');

    // Lazy reads use CAS reconciliation and cannot undo a newer completed save.
    const staleServer=new Server(),staleCache=memoryCache();const staleRecord=staleServer.commit('stale',ROUGH,'old ink');
    staleCache.values.set('stale',{version:1,uid:'stale',values:[[ROUGH,'old ink']],revisions:[[ROUGH,staleRecord.revision]],pending:[],cursor:0,sequence:0});
    const lazyReadStarted=deferred(),releaseLazyRead=deferred();let holdLazy=true;
    const stale=device('stale',staleServer,staleCache,{shouldHydrate:()=>false,request:async(address,options)=>{if(holdLazy&&new URL(address,'https://quiz.example').searchParams.get('key')===ROUGH){holdLazy=false;lazyReadStarted.resolve();await releaseLazyRead.promise;return staleRecord;}return staleServer.request('stale',address,options);}});
    await stale.api.ready();const staleLoading=stale.api.ensureKeys([ROUGH]);await lazyReadStarted.promise;stale.api.storage.setItem(ROUGH,'newer saved ink');await stale.api.flush();releaseLazyRead.resolve();await staleLoading;
    assert.equal(stale.api.storage.getItem(ROUGH),'newer saved ink');assert.equal(stale.changes.some(record=>record.value==='old ink'),false,'A late lazy response never regresses a newer ACK');
    const unresolvedNote='practice-quiz:paper:annotation:pending';staleServer.commit('stale',unresolvedNote,'remote ink');stale.api.storage.setItem(unresolvedNote,'local ink');await stale.api.ensureKeys([unresolvedNote]);assert.equal(stale.api.storage.getItem(unresolvedNote),'local ink');assert.equal(stale.api.conflicts().length,1);await stale.api.resolveConflict(unresolvedNote,'device');assert.equal(staleServer.record('stale',unresolvedNote).value,'local ink');

    // A newer manifest cannot consume an older response shared with a lazy read.
    const manifestServer=new Server(),manifestReadStarted=deferred(),releaseManifestRead=deferred();manifestServer.commit('manifest',ROUGH,'old page');let holdManifestRead=true,manifestGets=0;
    const manifest=device('manifest',manifestServer,memoryCache(),{shouldHydrate:()=>false,request:async(address,options)=>{
      if(new URL(address,'https://quiz.example').searchParams.get('key')===ROUGH){
        manifestGets++;
        if(holdManifestRead){holdManifestRead=false;const old=manifestServer.record('manifest',ROUGH);manifestReadStarted.resolve();await releaseManifestRead.promise;return old;}
      }
      return manifestServer.request('manifest',address,options);
    }});
    await manifest.api.ready();const sharedLazy=manifest.api.ensureKeys([ROUGH]);await manifestReadStarted.promise;manifestServer.commit('manifest',ROUGH,'new page');const newerManifest=manifest.api.refresh();await tick();releaseManifestRead.resolve();await Promise.all([sharedLazy,newerManifest]);
    assert.equal(manifestGets,2,'A response older than the manifest is fetched again after the shared read finishes');assert.equal(manifest.api.storage.getItem(ROUGH),'new page');await manifest.api.refresh();assert.equal(manifest.api.storage.getItem(ROUGH),'new page','Advancing the manifest cursor never loses the intervening change');

    // Repeated stale responses fail without advancing past the missing revision.
    const laggingServer=new Server();const oldLagging=laggingServer.commit('lagging',ROUGH,'old page');let lagging=false;
    const lagged=device('lagging',laggingServer,memoryCache(),{shouldHydrate:()=>false,request:(address,options)=>lagging&&new URL(address,'https://quiz.example').searchParams.get('key')===ROUGH?Promise.resolve(clone(oldLagging)):laggingServer.request('lagging',address,options)});
    await lagged.api.ready();await lagged.api.ensureKeys([ROUGH]);laggingServer.commit('lagging',ROUGH,'latest page');lagging=true;await assert.rejects(lagged.api.refresh(),/changed while loading/);assert.equal(lagged.api.storage.getItem(ROUGH),'old page');
    lagging=false;await lagged.api.refresh();assert.equal(lagged.api.storage.getItem(ROUGH),'latest page','A later successful poll can still fetch a revision missed by stale responses');

    // A timed-out initial cache read never replaces its unread offline outbox.
    const unreadSnapshot={uid:'unread',pending:[['private offline ink','keep']]},unreadBacking=memoryCache();unreadBacking.values.set('unread',clone(unreadSnapshot));let unreadWrites=0;
    const unreadCache={async read(){throw Error('Offline storage did not respond');},async write(uid,value){unreadWrites++;await unreadBacking.write(uid,value);}};
    const unreadServer=new Server();unreadServer.commit('unread',DRAFT,'confirmed cloud draft');const unread=device('unread',unreadServer,unreadCache);await unread.api.ready();
    assert.equal(unread.api.storage.getItem(DRAFT),'confirmed cloud draft');unread.api.storage.setItem(DRAFT,'new online answer');await unread.api.flush();await unread.api.persistPending();
    assert.equal(unreadServer.record('unread',DRAFT).value,'new online answer');assert.equal(unreadWrites,0,'Unread IndexedDB progress is preserved for a later recovery/reload');assert.deepEqual(unreadBacking.values.get('unread'),unreadSnapshot);assert.match(unread.events.at(-1).message,/could not be read.*kept unchanged/);assert.equal(unread.events.at(-1).state,'error');
    unreadServer.offline=true;unread.api.storage.setItem(DRAFT,'uncached offline answer');assert.equal(await unread.api.persistPending(),false);assert.equal(unread.api.hasUncachedChanges(),true);await assert.rejects(unread.api.prepareToLeave(),/Keep this tab open/);assert.equal(unread.api.storage.getItem(DRAFT),'uncached offline answer');assert.equal(unread.api.pending(),1);assert.deepEqual(unreadBacking.values.get('unread'),unreadSnapshot,'Blocking navigation also preserves the unread original cache');
    unreadServer.offline=false;await unread.api.prepareToLeave();assert.equal(unread.api.pending(),0);assert.equal(unread.api.hasUncachedChanges(),false);assert.equal(unreadServer.record('unread',DRAFT).value,'uncached offline answer','A confirmed server save permits navigation even when cache writes stay disabled');

    // Leaving must include edits made while an older durable write was waiting.
    const leavingServer=new Server(),leavingCache=memoryCache(),oldSaveStarted=deferred(),allowOldSave=deferred(),latestSaveStarted=deferred(),allowLatestSave=deferred();const writeLeaving=leavingCache.write;
    leavingCache.write=async(uid,value)=>{const draft=new Map(value.values).get(DRAFT);if(draft==='older edit'){oldSaveStarted.resolve();await allowOldSave.promise;}if(draft==='latest edit'){latestSaveStarted.resolve();await allowLatestSave.promise;}await writeLeaving(uid,value);};
    const leaving=device('leaving',leavingServer,leavingCache);await leaving.api.ready();leavingServer.offline=true;leaving.api.storage.setItem(DRAFT,'older edit');let leaveFinished=false;const leavingPage=leaving.api.prepareToLeave().then(()=>{leaveFinished=true;});await oldSaveStarted.promise;leaving.api.storage.setItem(DRAFT,'latest edit');allowOldSave.resolve();await latestSaveStarted.promise;await tick();assert.equal(leaveFinished,false,'Committing an older sequence cannot approve navigation past a newer edit');allowLatestSave.resolve();await leavingPage;assert.equal(new Map(leavingCache.values.get('leaving').values).get(DRAFT),'latest edit');

    // A complete persisted scope opens without waiting for session/network work.
    const required=['practice-quiz:theme',DRAFT,ATTEMPT],warmServer=new Server(),warmCache=memoryCache();
    const savedAttempt={...intent,summary:{score:1,maximum:100,percentage:1},results:[]};warmServer.commit('warm',DRAFT,'saved recent draft');warmServer.commit('warm',ATTEMPT,JSON.stringify(savedAttempt));
    const cold=device('warm',warmServer,warmCache,{startupKeys:required,shouldHydrate:()=>false});await cold.api.ready();assert.deepEqual(cold.api.getCachedAttempt('paper'),savedAttempt);await cold.api.persistPending();
    const initialWarmSnapshot=clone(warmCache.values.get('warm'));assert.equal(initialWarmSnapshot.version,2);assert.ok(initialWarmSnapshot.knownKeys.includes('practice-quiz:theme'),'A completed full manifest confirms absent startup keys');assert.equal(new Map(initialWarmSnapshot.revisions).get('practice-quiz:theme'),0);cold.api.close();
    const backgroundStarted=deferred(),allowBackground=deferred();let warmRequests=0;
    const warm=device('warm',warmServer,warmCache,{startupKeys:required,shouldHydrate:()=>false,request:async(...args)=>{warmRequests++;backgroundStarted.resolve();await allowBackground.promise;return warmServer.request('warm',...args);}});
    await warm.api.ready();assert.equal(warmRequests,0,'Warm ready does not wait for or even start a network request');assert.equal(warm.api.storage.getItem(DRAFT),'saved recent draft');assert.deepEqual(warm.api.getCachedAttempt('paper'),savedAttempt);assert.equal(warm.api.isHydrated(DRAFT),false,'Persisted provenance does not claim server hydration in this page visit');assert.equal(warm.events.at(-1).state,'cached');await warm.api.flush();assert.equal(warm.events.at(-1).state,'cached','An empty flush cannot claim account synchronization before warm revalidation');
    warmServer.commit('warm',DRAFT,'newer cross-device draft');const warming=warm.api.startBackgroundRefresh();assert.equal(warm.api.startBackgroundRefresh(),warming,'Post-mount background startup is idempotent');await backgroundStarted.promise;assert.equal(warm.api.storage.getItem(DRAFT),'saved recent draft');allowBackground.resolve();await warming;assert.equal(warm.api.storage.getItem(DRAFT),'newer cross-device draft');assert.equal(warm.changes.at(-1).value,'newer cross-device draft');
    warmServer.offline=true;warm.api.storage.setItem(ATTEMPT,JSON.stringify({...savedAttempt,summary:{score:999}}));assert.equal(warm.api.getCachedAttempt('paper'),undefined,'An optimistic pending attempt is never presented as a confirmed cached score');warmServer.offline=false;await warm.api.flush();

    // Uncached/evicted paper state cannot look fresh because other papers exist.
    warmServer.offline=true;const unknownRequired=['practice-quiz:theme','practice-quiz:unknown','practice-quiz:unknown:attempt'];const unknownScope=device('warm',warmServer,warmCache,{startupKeys:unknownRequired});await assert.rejects(unknownScope.api.ready(),/Network/);
    const foreignScope=device('foreign-warm',warmServer,warmCache,{startupKeys:required});await assert.rejects(foreignScope.api.ready(),/Network/);assert.equal(foreignScope.api.storage.length,0,'Warm cache proof belongs only to its captured UID');warmServer.offline=false;
    const absentCache=memoryCache(),absent=device('absent',warmServer,absentCache,{startupKeys:required});await absent.api.ready();assert.equal(absent.api.getCachedAttempt('paper'),null);absent.api.close();const absentWarm=device('absent',warmServer,absentCache,{startupKeys:required,request:async()=>{throw Error('Should not contact network');}});await absentWarm.api.ready();assert.equal(absentWarm.api.getCachedAttempt('paper'),null,'Confirmed empty papers reopen from an explicit absence marker');
    await assert.rejects(absentWarm.api.startBackgroundRefresh(),/Should not contact/);await absentWarm.api.flush();assert.equal(absentWarm.events.at(-1).state,'offline','A failed warm revalidation remains offline after an otherwise empty flush');

    // A legacy snapshot can migrate clean payloads, but never invents absence.
    const legacyCache=memoryCache(),legacyServer=new Server();legacyServer.commit('legacy',DRAFT,'legacy clean draft');legacyCache.values.set('legacy',{version:1,uid:'legacy',values:[[DRAFT,'legacy clean draft']],revisions:[[DRAFT,1]],pending:[],sequence:0,cursor:1});
    const legacy=device('legacy',legacyServer,legacyCache,{startupKeys:required});await legacy.api.ready();assert.ok(legacyServer.calls.some(call=>call.address.includes('since=')),'A v1 cache with no attempted/absent proof requires online verification');assert.equal(legacyCache.values.get('legacy').version,2);assert.equal(legacy.api.getCachedAttempt('paper'),null);assert.equal(legacy.api.storage.getItem(DRAFT),'legacy clean draft');const legacyCalls=legacyServer.calls.length;await legacy.api.startBackgroundRefresh();assert.equal(legacyServer.calls.length,legacyCalls,'Cold post-mount startup does not repeat its completed manifest scan');
    const invalidCache=memoryCache();invalidCache.values.set('broken',{version:2,uid:'broken',values:[[DRAFT,'old']],revisions:[[DRAFT,1]],pending:[],knownKeys:required,lastUsed:[],sequence:0});const invalidServer=new Server();invalidServer.offline=true;const invalidScope=device('broken',invalidServer,invalidCache,{startupKeys:required});await assert.rejects(invalidScope.api.ready(),/Network/);assert.equal(invalidScope.api.storage.length,0,'Malformed v2 missing markers cannot grant warm readiness or partially restore an outbox');assert.equal(invalidCache.values.get('broken').version,2);

    // LRU pruning affects only clean disk snapshots, retaining live history data.
    const lruCache=memoryCache(),lruServer=new Server(),thirdNote='practice-quiz:third:rough:Q1',unused='practice-quiz:unused';
    const lruValues=[[DRAFT,'recent draft'],[ATTEMPT,JSON.stringify(savedAttempt)],[ROUGH,'A'],[ANNOTATION,'B'],[thirdNote,'C'],[unused,'unused draft']];
    lruCache.values.set('lru',{version:2,uid:'lru',values:lruValues,revisions:[...lruValues.map(([key])=>[key,1]),['practice-quiz:theme',0]],pending:[],knownKeys:[...lruValues.map(([key])=>key),'practice-quiz:theme'],lastUsed:[[ROUGH,1],[ANNOTATION,2],[thirdNote,3]],sequence:0,cursor:0});
    const lru=device('lru',lruServer,lruCache,{startupKeys:required,cacheLimits:{maxEntries:2,maxBytes:1024}});await lru.api.ready();assert.equal(lru.api.storage.getItem(ROUGH),'A');await lru.api.persistPending();const diskLru=lruCache.values.get('lru'),diskValues=new Map(diskLru.values);assert.equal(diskValues.has(ROUGH),true);assert.equal(diskValues.has(thirdNote),true);assert.equal(diskValues.has(ANNOTATION),false);assert.equal(diskValues.has(unused),false);assert.equal(diskValues.has(DRAFT),true);assert.equal(diskValues.has(ATTEMPT),true);assert.equal(diskLru.knownKeys.includes(ANNOTATION),false);assert.equal(new Map(diskLru.revisions).has(ANNOTATION),false);assert.equal(lru.api.storage.getItem(ANNOTATION),'B','Pruning does not remove live facade bytes or controller undo histories');
    lruServer.offline=true;const evicted=device('lru',lruServer,lruCache,{startupKeys:['practice-quiz:theme',unused,`${unused}:attempt`]});await assert.rejects(evicted.api.ready(),/Network/);lruServer.offline=false;
    const rawPending='  '+drawing+'  ',pinKey='practice-quiz:offline:rough:Q1';lru.api.storage.setItem(pinKey,rawPending);await lru.api.persistPending();assert.equal(new Map(lruCache.values.get('lru').values).get(pinKey),rawPending);assert.equal(new Map(lruCache.values.get('lru').pending).get(pinKey).value,rawPending,'Large outbox values are exempt from clean-cache limits and never parsed/reformatted');

    // Repeated rendering reads share one metadata checkpoint, not one full write each.
    const usageCache=memoryCache();usageCache.values.set('usage',{...clone(initialWarmSnapshot),uid:'usage'});const writeUsage=usageCache.write;let usageWrites=0;usageCache.write=async(...args)=>{usageWrites++;await writeUsage(...args);};
    const usage=device('usage',warmServer,usageCache,{startupKeys:required});await usage.api.ready();for(let read=0;read<100;read++)usage.api.storage.getItem(DRAFT);assert.equal(usageWrites,0);await new Promise(resolve=>setTimeout(resolve,300));assert.equal(usageWrites,1,'Read-only cache usage is debounced into one durable LRU update');usage.api.storage.getItem(DRAFT);usage.api.close();await new Promise(resolve=>setTimeout(resolve,300));assert.equal(usageWrites,1,'Closing an account cancels deferred read-touch writes');

    // Earlier absence snapshots cannot delete a save ACKed while they were held.
    const absenceServer=new Server(),absenceCache=memoryCache(),absenceStarted=deferred(),releaseAbsence=deferred();let holdEmpty=false;
    const absenceCold=device('absence-race',absenceServer,absenceCache,{startupKeys:required});await absenceCold.api.ready();absenceCold.api.close();
    const absence=device('absence-race',absenceServer,absenceCache,{startupKeys:required,request:async(address,options)=>{if(holdEmpty&&address.includes('since=')){holdEmpty=false;absenceStarted.resolve();await releaseAbsence.promise;return {records:[],cursor:0,hasMore:false};}return absenceServer.request('absence-race',address,options);}});
    await absence.api.ready();holdEmpty=true;const heldAbsence=absence.api.startBackgroundRefresh();await absenceStarted.promise;absence.api.storage.setItem(DRAFT,'just ACKed draft');await absence.api.flush();releaseAbsence.resolve();await heldAbsence;assert.equal(absence.api.storage.getItem(DRAFT),'just ACKed draft');assert.equal(absence.api.pending(),0,'Old confirmed-missing inference never undoes a newer server save');

    // Import checks unknown/unhydrated cloud notes and validates all inputs first.
    const importHome=device('scoped',scopeServer,memoryCache(),{shouldHydrate:key=>!isNote(key)});await importHome.api.ready();const writesBefore=scopeServer.calls.filter(call=>call.method==='PUT').length;
    await assert.rejects(importHome.api.importEntries([['practice-quiz:fresh','new draft'],[OTHER_NOTE,'different old note']]),/different progress/);
    assert.equal(scopeServer.calls.filter(call=>call.method==='PUT').length,writesBefore);assert.equal(importHome.api.storage.getItem('practice-quiz:fresh'),null,'A later cloud conflict prevents every import write');
    scopeServer.validate=async body=>{if(body.key==='practice-quiz:bad:rough:Q1')throw fail(400,'Malformed legacy drawing');};
    await assert.rejects(importHome.api.importEntries([['practice-quiz:fresh','valid draft'],['practice-quiz:bad:rough:Q1','bad drawing']]),/Malformed/);assert.equal(importHome.api.pending(),0);assert.equal(scopeServer.record('scoped','practice-quiz:fresh').deleted,true);assert.equal(importHome.api.storage.getItem('practice-quiz:fresh'),null,'Validation of every import completes before any record is queued');scopeServer.validate=null;
    const importCanonical=device('import',scopeServer,memoryCache(),{shouldHydrate:key=>!isNote(key)});await importCanonical.api.ready();scopeServer.normalize=(key,value)=>key.endsWith(':attempt')?JSON.stringify({...JSON.parse(value),summary:{score:1}}):value;
    await importCanonical.api.importEntries([[ATTEMPT,JSON.stringify(intent)],[ROUGH,drawing]]);assert.equal((await importCanonical.api.getAttempt('paper')).summary.score,1,'Imports enqueue the server-validated canonical attempt');assert.equal(scopeServer.record('import',ROUGH).value,drawing);scopeServer.normalize=null;

    // Server validation errors are not mislabeled as an offline connection.
    server.rejectWrite=fail(400,'Invalid numerical draft');reloaded.api.storage.setItem(DRAFT,'rejected but retained');await assert.rejects(reloaded.api.flush(),/Invalid numerical/);assert.equal(reloaded.events.at(-1).state,'error');assert.equal(reloaded.api.storage.getItem(DRAFT),'rejected but retained');server.rejectWrite=null;await reloaded.api.flush();

    // A late response from a signed-out account cannot repaint another session.
    const late=device('carol',server),lateStarted=deferred(),lateRelease=deferred();await late.api.ready();
    server.afterPut=async(uid)=>{if(uid==='carol'){lateStarted.resolve();await lateRelease.promise;}};late.api.storage.setItem(DRAFT,'Carol edit');const lateSend=late.api.flush();await lateStarted.promise;const beforeClose=late.changes.length;late.api.close();lateRelease.resolve();await lateSend;server.afterPut=null;assert.equal(late.changes.length,beforeClose);
    assert.throws(()=>late.api.storage.setItem(DRAFT,'stale edit'),/no longer active/);
    console.log('Cloud sync checks passed: two-device resume, account isolation, offline outbox preservation, 3MiB notes, lazy/scoped hydration, background startup uploads, bounded reads, pointer locks, edit/ACK races, CAS conflicts, import validation and confirmed Submit/reset guards.');
  } finally {for(const api of devices)api.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
