// Projector window of Dieselbe Antwort against the real PostgreSQL RPCs (test-only bridge, no live project).
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const teacher='11111111-1111-4111-8111-111111111111',lit=s=>"'"+String(s).replace(/'/g,"''")+"'";
const signatures={same_question_list:[],same_question_save:['p_id','p_question','p_kind'],same_question_delete:['p_id'],same_quiz_list:[],same_quiz_save:['p_id','p_name','p_question_ids'],same_quiz_delete:['p_id'],same_quiz_start:['p_id'],same_create:['p_round_count','p_question_ids'],same_join:['p_code','p_name','p_token'],same_host_state:['p_session_id'],same_player_state:['p_session_id','p_player_id','p_token'],same_host_action:['p_session_id','p_round','p_phase','p_action'],same_answer:['p_session_id','p_player_id','p_token','p_round','p_answer'],same_manage:['p_session_id','p_round','p_phase','p_action','p_target','p_team','p_value'],classroom_resolve_code:['p_join_code','p_kind_hint'],classroom_kick_player:['p_kind','p_session_id','p_player_id'],classroom_presence:['p_kind','p_session_id','p_player_id','p_token','p_away'],classroom_presence_list:['p_kind','p_session_id']};
const participant=new Set(['classroom_presence','same_join','same_player_state','same_answer','classroom_resolve_code']);
function value(v){if(v==null)return 'null';if(Array.isArray(v))return 'array['+v.map(Number).join(',')+']::bigint[]';return typeof v==='number'?String(v):lit(v);}
let db,serial=Promise.resolve();
function sql(query){if(db)return db.exec(query);return Promise.resolve(execFileSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim().split('\n').filter(Boolean).at(-1));}
async function rpc(name,args,host){
 if(!signatures[name]){if(['bluff_quiz_list','rather_quiz_list','yesno_game_list','closer_quiz_list'].includes(name))return {ok:true,quizzes:[],games:[],sessions:[]};throw Error('Unknown RPC '+name);}
 if(!host&&!participant.has(name))throw Error('RPC denied');
 const query='begin;'+(host?"select set_config('request.jwt.claim.sub',"+lit(teacher)+",true);set local role authenticated;":'set local role anon;')+'select public.'+name+'('+signatures[name].map(k=>k+'=>'+(k==='p_value'?lit(JSON.stringify(args[k]??null))+'::jsonb':value(args[k]))).join(',')+');commit;';
 if(db){const results=await sql(query);return Object.values(results.filter(r=>r.rows.length).at(-1).rows[0])[0];}
 return JSON.parse(await sql(query));
}
function load(file){return fs.readFileSync(file,'utf8').replace(/^\\set.*$/mg,'').replace(/^\\ir (.*)$/mg,(_,f)=>load(path.resolve(path.dirname(file),f.trim())));}
(async()=>{
 if(process.env.SAME_PGLITE){const {PGlite}=require(process.env.SAME_PGLITE);db=new PGlite();await db.exec(load(path.join(root,'tests/same-db.sql')));}
 await sql('insert into auth.users(id) values('+lit(teacher)+') on conflict do nothing');
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){let raw='';for await(const c of req)raw+=c;const {name,args={},host}=JSON.parse(raw);const task=serial.then(()=>rpc(name,args,host));serial=task.catch(()=>{});try{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:await task}));}catch(e){console.error(name,e);res.end(JSON.stringify({error:{message:e.message}}));}return;}
  const url=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+url);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));}catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox'],...(process.env.SAME_BROWSER?{executablePath:process.env.SAME_BROWSER}:{})}),contexts=[],errors=[];
 async function page(host,viewport){const c=await browser.newContext({viewport});contexts.push(c);await c.addInitScript(host=>{
  window.__payloads=[];window.supabase={createClient:()=>({from(){const q={select(){return q},eq(){return q},async maybeSingle(){return {data:{revision:1,payload:{quizzes:[{id:'classic',title:'Klassisches Quiz',questions:[]}]}}}}};return q;},auth:{async getUser(){return {data:{user:host?{id:'11111111-1111-4111-8111-111111111111'}:null}}}},async rpc(name,args){if(window.__failSync&&name.startsWith('same_'))return {error:{message:'Test offline'}};const r=await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args,host})});const payload=await r.json();window.__payloads.push({name,payload});return payload;},channel(){const c={on(){return c},subscribe(cb){cb('SUBSCRIBED');return c;}};return c;},removeChannel(){}})};
 },host);await c.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:''}));const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{assert.notEqual(d.type(),'prompt','No text correction or point prompt');d.accept();});return p;}
 async function footerBelowApp(p){assert(await p.evaluate(()=>{const footer=document.getElementById('bluffConnectionStatus');return !footer||(footer.tagName==='FOOTER'&&footer.getBoundingClientRect().top>=document.getElementById('app').getBoundingClientRect().bottom-1);}), 'Connection status is below the app');}
 async function playerViewOnly(p){assert.equal(await p.locator('.same-teams,.same-person,.same-answer,[data-action="reveal"],[data-action="override"]').count(),0,'Player view contains no team board, answers or host controls');assert.equal(await p.locator('.ranking-panel,.bluff-final-ranking').count(),1,'Player sees one ranking');}
 async function rankingSpacing(p){assert(await p.locator('.ranking-panel').evaluate(el=>{const title=el.querySelector('h2').getBoundingClientRect(),tile=el.querySelector('.same-score').getBoundingClientRect();return tile.top-title.bottom>=15;}),'Ranking title has at least 15px clearance');}
 async function teamColumns(p){const boxes=await p.locator('.same-team[data-team="1"],.same-team[data-team="2"]').evaluateAll(els=>els.map(el=>{const b=el.getBoundingClientRect();return {x:b.x,y:b.y,right:b.right};}));assert.equal(boxes.length,2);assert(Math.abs(boxes[0].y-boxes[1].y)<2,'Teams start on the same row');assert(boxes[1].x>boxes[0].right,'Teams stand beside one another');}
 const shot=async(p,name)=>{await p.evaluate(()=>scrollTo(0,0));await footerBelowApp(p);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+name);await p.screenshot({path:path.join(output,'same-'+name+'.png'),fullPage:true});};
 try{
  // A fixed association question and a one-round game, created through the same RPCs the dashboard uses.
  const q=await rpc('same_question_save',{p_id:null,p_question:'Nenne eine Farbe für den Beamer-Test.',p_kind:'association'},true);
  const game=await rpc('same_create',{p_round_count:1,p_question_ids:[q.id]},true);assert(game.ok,JSON.stringify(game));
  const host=await page(true,{width:1280,height:900});await host.goto(base+'/apps/quiz-studio/same/live.html?session='+game.session_id);await host.locator('[data-action="participation"]').waitFor();
  // Without the projector window nothing changes apart from one header button.
  assert.equal((await host.locator('[data-action="beamer"]').innerText()).trim(),'Beamer-Fenster');assert.equal(await host.locator('#app.same-presenter').count(),0);assert(await host.locator('.bluff-rules').count()>0);
  const [beamer]=await Promise.all([host.context().waitForEvent('page'),host.locator('[data-action="beamer"]').click()]);
  beamer.on('pageerror',e=>errors.push(e.message));
  await beamer.locator('.beamer-code').waitFor();assert.equal(new URL(beamer.url()).searchParams.get('view'),'beamer');
  assert.equal(await beamer.locator('.beamer-code').innerText(),game.join_code);await beamer.locator('.beamer-qr :is(canvas,img):visible').first().waitFor();
  const noControls=async()=>assert.equal(await beamer.locator(':is(button,a[href],select,input,textarea):visible').count(),0,'The projector shows no controls');
  const fits=async label=>{const r=await beamer.evaluate(()=>{const bad=[...document.querySelectorAll('[data-fit]')].filter(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1).map(el=>el.className);const out=[...document.querySelectorAll('.beamer-stage :is(.same-person,.bluff-score,.beamer-question-text,.beamer-code,.beamer-qr)')].filter(el=>{const b=el.getBoundingClientRect();return b.bottom>innerHeight+1||b.right>innerWidth+1||b.top<-1||b.left<-1;}).length;return {bad,out,scroll:document.documentElement.scrollHeight>innerHeight+1};});assert.deepEqual(r,{bad:[],out:0,scroll:false},label);};
  await noControls();
  // The teacher window becomes the compact control view.
  await host.locator('#app.same-presenter').waitFor();assert.equal((await host.locator('[data-action="beamer-close"]').innerText()).trim(),'Beamer schließen');assert.equal(await host.locator('.bluff-rules').count(),0);
  const names=['Ada','Ben','Cleo','Dora'],players=[];
  for(const name of names){const p=await page(false,{width:390,height:844});await p.goto(base+'/apps/quiz-studio/same/student.html?code='+game.join_code);await p.locator('#playerName').fill(name);await p.locator('#joinForm [type="submit"]').click();await p.getByText('Wartelobby',{exact:true}).waitFor();players.push(p);}
  await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-stage .same-person').length===4);
  assert.equal(await beamer.locator('.beamer-players h2').innerText(),'4 dabei');
  for(const name of names){const select=host.locator('.same-person').filter({has:host.getByText(name,{exact:true})}).locator('[data-assign]');const id=await select.getAttribute('data-assign');const team=names.indexOf(name)<2?'1':'2';await Promise.all([host.waitForResponse(r=>r.url().endsWith('/rpc')&&r.request().postDataJSON()?.name==='same_manage'),select.selectOption(team)]);await host.locator('#app:not([inert])').waitFor();await host.waitForFunction(({id,team})=>document.querySelector('[data-assign="'+id+'"]')?.value===team,{id,team});}
  await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-stage .same-team[data-team="1"] .same-person').length===2&&document.querySelectorAll('.beamer-stage .same-team[data-team="2"] .same-person').length===2);
  await host.locator('#timerSeconds').fill('90');await Promise.all([host.waitForResponse(r=>r.url().endsWith('/rpc')&&r.request().postDataJSON()?.name==='same_manage'),host.locator('#settingsForm [type="submit"]').click()]);await host.locator('#app:not([inert])').waitFor();
  await fits('Lobby');await noControls();await beamer.screenshot({path:path.join(output,'same-beamer-lobby.png')});
  // The compact view stays put while the projector window is open.
  const flips=await host.evaluate(()=>new Promise(resolve=>{let n=0;const o=new MutationObserver(()=>{if(!document.querySelector('#app.same-presenter'))n++;});o.observe(document.getElementById('app'),{attributes:true,childList:true,subtree:true});setTimeout(()=>{o.disconnect();resolve(n);},7000);}));
  assert.equal(flips,0,'Teacher view never left the compact layout');
  // Round: the projector shows question, timer and who has answered, never the hidden answers.
  await host.locator('[data-action="start"]').click();
  await beamer.locator('.beamer-question-text').getByText('Nenne eine Farbe für den Beamer-Test.').waitFor();
  assert(await beamer.locator('.beamer-question-text').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=36,'Large question text');
  await beamer.waitForFunction(()=>/^\d+$/.test(document.querySelector('[data-same-timer]')?.textContent||''));
  // Away marker: blue on the laptop and on the projector while a player's page is hidden.
  {const hide=async(page,hidden)=>page.evaluate(h=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>h?'hidden':'visible'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>h});document.dispatchEvent(new Event('visibilitychange'));},hidden);
   await hide(players[1],true);await beamer.locator('.beamer-stage .same-person.away').waitFor();await host.locator('.same-person.away').waitFor();
   assert.equal(await beamer.locator('.beamer-stage .same-person.away').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(37, 99, 235)');
   await beamer.screenshot({path:path.join(output,'same-beamer-away.png')});
   await hide(players[1],false);await beamer.locator('.same-person.away').waitFor({state:'detached'});await host.locator('.same-person.away').waitFor({state:'detached'});}
  for(const [i,answer] of ['Rot','rot','Blau'].entries()){await players[i].locator('#answerText').fill(answer);await players[i].locator('#answerForm button').click();await players[i].getByText('✓ Deine Antwort ist gespeichert.',{exact:true}).waitFor();}
  await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-stage .same-person.has-answer').length===3);
  const hidden=(await beamer.locator('#app').innerText()).toLowerCase();assert(!hidden.includes('rot')&&!hidden.includes('blau'),'Hidden answers stay off the projector');
  assert.equal(await beamer.locator('.beamer-count').innerText(),'3 von 4 haben geantwortet');
  await noControls();await fits('Answers');await beamer.screenshot({path:path.join(output,'same-beamer-answers.png')});
  await host.screenshot({path:path.join(output,'same-beamer-teacher.png'),fullPage:true});
  // The last answer closes the input automatically; nothing is revealed yet.
  await players[3].locator('#answerText').fill('Grün');await players[3].locator('#answerForm button').click();
  await beamer.getByText('Die Antworten werden aufgedeckt.',{exact:true}).waitFor();assert.equal(await beamer.locator('.same-answer').count(),0);
  // Reveal one answer after another from the laptop; each appears on the projector.
  await host.locator('[data-action="reveal"]').first().waitFor();
  await host.locator('[data-action="reveal"]').first().click();await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-stage .same-answer').length===1);
  assert(!(await beamer.locator('#app').innerText()).toLowerCase().includes('grün'),'Only revealed answers appear');
  while(await host.locator('[data-action="reveal"]').count()){await host.locator('[data-action="reveal"]').first().click();await host.waitForTimeout(150);}
  await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-stage .same-answer').length===4);
  await noControls();await fits('Reveal');await beamer.waitForFunction(()=>document.getAnimations().every(x=>x.playState==='finished'));await beamer.screenshot({path:path.join(output,'same-beamer-reveal.png')});
  await host.locator('[data-action="scores"]').click();await beamer.locator('.same-round-points').first().waitFor();
  assert((await beamer.locator('.same-team[data-team="1"] .same-round-points').innerText()).includes('3'),'Team 1 scores 3 points');
  await beamer.setViewportSize({width:1366,height:600});await beamer.waitForTimeout(300);await fits('Short laptop window');await beamer.setViewportSize({width:1280,height:900});
  // Final standings.
  await host.locator('[data-action="next"]').click();await beamer.getByRole('heading',{name:'Endplatzierung',exact:true}).waitFor();
  assert.equal(await beamer.locator('.same-beamer-final .bluff-score').count(),2);await noControls();await fits('Final');await beamer.screenshot({path:path.join(output,'same-beamer-final.png')});
  // Closing from the laptop restores the normal view; closing the projector window itself does too.
  await Promise.all([beamer.waitForEvent('close'),host.locator('[data-action="beamer-close"]').click()]);
  await host.locator('#app.same-presenter').waitFor({state:'detached'});await host.locator('[data-action="beamer"]').waitFor();
  const [again]=await Promise.all([host.context().waitForEvent('page'),host.locator('[data-action="beamer"]').click()]);
  await again.locator('.same-beamer-final').waitFor();await host.locator('#app.same-presenter').waitFor();
  await again.close();await host.locator('#app.same-presenter').waitFor({state:'detached',timeout:10000});
  await host.setViewportSize({width:390,height:844});assert(await host.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await host.locator('[data-action="beamer"]:visible').count(),0,'No projector button on phones');
  assert.deepEqual(errors,[]);
  console.log('PASS: Dieselbe Antwort projector window without controls, compact stable control view, lobby teams, timer, hidden answers until revealed one by one, round points, final standings, short window fits, closing from both sides');
 }finally{for(const c of contexts)await c.close();await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
