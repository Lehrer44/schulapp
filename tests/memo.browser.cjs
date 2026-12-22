// Merken in the browser against actual PostgreSQL through a test-only RPC bridge. No live project or credentials.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const teacher='11111111-1111-4111-8111-111111111111',lit=s=>"'"+String(s).replace(/'/g,"''")+"'";
const signatures={memo_question_list:[],memo_question_image:['p_image_id'],memo_question_save:['p_id','p_image','p_aspect','p_seconds','p_tasks'],memo_question_delete:['p_id'],memo_quiz_list:[],memo_quiz_save:['p_id','p_name','p_question_ids'],memo_quiz_delete:['p_id'],memo_quiz_start:['p_id'],memo_create:['p_round_count','p_question_ids'],memo_join:['p_code','p_name','p_token'],memo_host_state:['p_session_id'],memo_host_image:['p_session_id'],memo_player_state:['p_session_id','p_player_id','p_token'],memo_player_image:['p_session_id','p_player_id','p_token'],memo_host_action:['p_session_id','p_round','p_phase','p_action'],memo_answer:['p_session_id','p_player_id','p_token','p_round','p_answers'],classroom_resolve_code:['p_join_code','p_kind_hint'],classroom_kick_player:['p_kind','p_session_id','p_player_id'],classroom_presence:['p_kind','p_session_id','p_player_id','p_token','p_away'],classroom_presence_list:['p_kind','p_session_id']};
const jsonArgs=new Set(['p_tasks','p_answers']);
const participant=new Set(['classroom_presence','memo_join','memo_player_state','memo_player_image','memo_answer','classroom_resolve_code']);
function value(k,v){if(jsonArgs.has(k))return lit(JSON.stringify(v??null))+'::jsonb';if(v==null)return 'null';if(Array.isArray(v))return 'array['+v.map(Number).join(',')+']::bigint[]';return typeof v==='number'?String(v):lit(v);}
let serial=Promise.resolve();
const sql=query=>execFileSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8',maxBuffer:64*1024*1024}).trim().split('\n').filter(Boolean).at(-1);
async function rpc(name,args,host){
 if(!signatures[name]){if(['bluff_quiz_list','rather_quiz_list','same_quiz_list','yesno_game_list','closer_quiz_list'].includes(name))return {ok:true,quizzes:[],games:[],sessions:[]};throw Error('Unknown RPC '+name);}
 if(!host&&!participant.has(name))throw Error('RPC denied');
 return JSON.parse(sql('begin;'+(host?"select set_config('request.jwt.claim.sub',"+lit(teacher)+",true);set local role authenticated;":'set local role anon;')+'select public.'+name+'('+signatures[name].map(k=>k+'=>'+value(k,args[k])).join(',')+');commit;'));
}
(async()=>{
 sql('insert into auth.users(id) values('+lit(teacher)+') on conflict do nothing');
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){let raw='';for await(const c of req)raw+=c;const {name,args={},host}=JSON.parse(raw);const task=serial.then(()=>rpc(name,args,host));serial=task.catch(()=>{});try{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:await task}));}catch(e){console.error(name,e.message.slice(0,300));res.end(JSON.stringify({error:{message:e.message}}));}return;}
  const url=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+url);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.woff2')?'font/woff2':'text/html');res.end(fs.readFileSync(file));}catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox']}),contexts=[],errors=[];
 async function page(host,viewport,context){const c=context||await browser.newContext({viewport});if(!context){contexts.push(c);await c.addInitScript(host=>{
  window.__payloads=[];window.supabase={createClient:()=>({from(){const q={select(){return q},eq(){return q},async maybeSingle(){return {data:{revision:1,payload:{quizzes:[{id:'classic',title:'Klassisches Quiz',questions:[]}]}}}}};return q;},auth:{async getUser(){return {data:{user:host?{id:'11111111-1111-4111-8111-111111111111'}:null}}}},async rpc(name,args){const r=await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args,host})});const payload=await r.json();window.__payloads.push({name,args,payload});return payload;},channel(){const c={on(){return c},subscribe(cb){cb('SUBSCRIBED');return c;}};return c;},removeChannel(){}})};
 },host);await c.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:''}));}const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());return p;}
 const shot=async(p,name)=>{assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+name);await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:path.join(output,'memo-'+name+'.png'),fullPage:true});};
 const pinAt=async(img,fx,fy)=>{await img.scrollIntoViewIfNeeded();const b=await img.boundingBox();await img.page().mouse.click(b.x+b.width*fx,b.y+b.height*fy);};
 const png=Buffer.from(fs.readFileSync(path.join(root,'supabase/memo.sql'),'utf8').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)[1],'base64');
 try{
  // Dashboard tile and picture collection with the two starter pictures.
  const host=await page(true,{width:1280,height:900});await host.goto(base+'/apps/quiz-studio/index.html');await host.locator('#memoLibrary .empty').waitFor();
  assert.equal(await host.locator('#memoLibrary h2').innerText(),'Merken');
  await host.locator('#memoLibrary a').click();await host.waitForURL('**/memo/index.html');await host.locator('[data-action="edit-question"]').first().waitFor();
  assert.equal(await host.locator('[data-action="edit-question"]').count(),10);
  await host.waitForFunction(()=>[...document.querySelectorAll('img.memo-thumb')].every(i=>i.naturalWidth>0));
  await host.getByText('Wie viele rote Kreise waren zu sehen?',{exact:false}).waitFor();
  // New picture: upload, three tasks of different kinds, validation before saving.
  await host.locator('[data-action="new-question"]').click();
  await host.locator('#memoImageInput').setInputFiles({name:'bild.png',mimeType:'image/png',buffer:png});await host.locator('.memo-preview img').waitFor();
  await host.locator('#memoSeconds').fill('5');
  await host.locator('#taskQuestion0').fill('Wie viele blaue Quadrate waren zu sehen?');await host.locator('#taskAnswer0').fill('drei');
  await host.locator('#questionForm [type="submit"]').click();await host.getByText(/Gib die Lösung als Zahl ein/).waitFor();
  await host.locator('#taskAnswer0').fill('3');await host.locator('#taskUnit0').fill('Quadrate');
  await host.locator('[data-action="add-task"]').click();await host.locator('#taskQuestion1').fill('Wo befand sich das gelbe Dreieck?');
  await host.locator('[data-task-box="1"] select').selectOption('pin');await host.locator('[data-pin-task="1"] .quiz-pin-board img').waitFor();
  await host.locator('#questionForm [type="submit"]').click();await host.getByText(/Klicke auf die gesuchte Stelle im Bild\.$/).waitFor();
  await pinAt(host.locator('[data-pin-task="1"] .quiz-pin-board img'),.4125,.6);
  await host.locator('[data-action="add-task"]').click();await host.locator('[data-task-box="2"] select').selectOption('choice');
  await host.locator('#taskQuestion2').fill('Welche Farbe hatten die Kreise?');
  const opts=host.locator('[data-task-box="2"] [data-field="option"]');await opts.nth(0).fill('Blau');await opts.nth(1).fill('Rot');await opts.nth(2).fill('Grün');
  await host.locator('[data-task-box="2"] input[type="radio"]').nth(1).check();
  assert.equal(await host.locator('[data-action="add-task"]').count(),0,'At most three questions per picture');
  await shot(host,'editor-desktop');
  await host.locator('#questionForm [type="submit"]').click();await host.getByText('Bild gespeichert.',{exact:true}).waitFor();
  assert.equal(await host.locator('[data-action="edit-question"]').count(),11);
  const saved=JSON.parse(sql("select tasks from private.memo_questions where tasks->0->>'question' like 'Wie viele blaue%'"));
  assert.equal(saved[0].answer,3);assert.equal(saved[1].kind,'pin');assert(Math.abs(saved[1].x-41.25)<1&&Math.abs(saved[1].y-60)<1,JSON.stringify(saved[1]));assert.equal(saved[2].correct,1);
  // Editing keeps the picture and the pin target.
  await host.locator('.memo-row').filter({hasText:'blaue Quadrate'}).locator('[data-action="edit-question"]').click();await host.locator('[data-pin-task="1"] .quiz-pin-target:not([hidden])').waitFor();await host.locator('[data-action="cancel-edit"]').click();
  await shot(host,'catalog-desktop');
  // Saved game from the new picture, then the live room.
  await host.locator('.studio-header a.btn[href="../index.html"]').click();await host.locator('#memoLibrary .empty').waitFor();
  await host.locator('[data-memo-action="new"]').click();await host.locator('#memoQuizName').fill('Gedächtnistraining');
  await host.locator('.bluff-question-choice').filter({hasText:'blaue Quadrate'}).locator('input').check();
  await host.waitForFunction(()=>[...document.querySelectorAll('dialog img.memo-pick-thumb')].every(i=>i.naturalWidth>0));
  await host.locator('#memoQuizForm [type="submit"]').click();await host.getByText('Gedächtnistraining',{exact:true}).waitFor();
  await host.locator('[data-memo-action="start"]').click();await host.waitForURL('**/memo/live.html?session=*');await host.locator('.bluff-start-card').waitFor();
  const sid=new URL(host.url()).searchParams.get('session'),code=sql('select join_code from private.memo_sessions where id='+lit(sid));
  const players=[];
  for(const name of ['Ada','Ben']){const p=await page(false,{width:390,height:844});players.push(p);await p.goto(base+'/join.html?code='+code+'&kind=memo');await p.waitForURL('**/memo/student.html?code=*');await p.locator('#playerName').fill(name);await p.locator('#joinForm [type="submit"]').click();await p.getByText('Wartelobby',{exact:true}).waitFor();}
  await host.locator('.bluff-score').filter({hasText:'Ben'}).waitFor();
  assert.equal(await host.locator('.memo-display input:checked').getAttribute('value'),'both');
  await shot(host,'lobby-desktop');
  // Show: the picture appears on all screens with a countdown and disappears by itself.
  await host.locator('[data-action="start"]').click();
  // (The test fakes realtime with the 2-second poll, so the picture stays 5 seconds here.)
  await Promise.all([host,...players].map(async p=>{await p.locator('img.memo-picture').waitFor({timeout:4000});await p.waitForFunction(()=>document.querySelector('img.memo-picture')?.naturalWidth>0);}));
  assert(await players[0].locator('[data-countdown] b').innerText().then(t=>/^[1-5] s$/.test(t)));
  await Promise.all([shot(players[0],'show-mobile'),shot(host,'show-desktop')]);
  for(const p of players)await p.locator('#answerForm').waitFor({timeout:10000});
  assert.equal(await players[0].locator('img.memo-picture').count(),0,'Picture hidden while answering');
  // Before the reveal nobody receives solutions, and the picture is refused once hidden.
  for(const p of players)assert(await p.evaluate(()=>window.__payloads.filter(x=>x.name==='memo_player_state'&&x.payload.data?.phase!=='reveal'&&x.payload.data?.tasks).every(x=>x.payload.data.tasks.every(t=>!('answer' in t)&&!('x' in t)&&!('correct' in t)&&!('answers' in t))&&x.payload.data.results.length===0)));
  assert.equal((await rpc('memo_player_image',{p_session_id:sid,p_player_id:sql("select id from private.memo_players where name='Ada'"),p_token:'0'.repeat(64)},false)).error,'INVALID_PARTICIPANT_TOKEN');
  // Answers: Ada all three (exact, inside, correct), Ben a number off by one and a far pin.
  const [ada,ben]=players;
  await ada.locator('#answer0').fill('3');await pinAt(ada.locator('[data-answer-pin="1"] .quiz-pin-board img'),.42,.6);
  await ada.locator('.memo-choice').filter({hasText:'Rot'}).click();await shot(ada,'answer-mobile');
  await ada.locator('#sendAnswers').click();await ada.getByText('✓ Gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await ben.locator('#answer0').fill('vier');await ben.locator('#sendAnswers').click();await ben.getByText(/Frage 1:/).waitFor();
  await ben.locator('#answer0').fill('4');await pinAt(ben.locator('[data-answer-pin="1"] .quiz-pin-board img'),.9,.1);
  await ben.locator('#sendAnswers').click();await ben.getByText('✓ Gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await ben.reload();await ben.getByText('✓ Gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();assert.equal(await ben.locator('#answer0').inputValue(),'4');
  await host.getByText('2 von 2 haben geantwortet',{exact:true}).waitFor();assert.equal(await host.locator('.bluff-score.has-answer').count(),2);
  await shot(host,'answer-desktop');
  // Reveal: picture back with solution circle and named pins, choice counts, number list with points.
  await host.locator('[data-action="reveal"]').click();await host.locator('.memo-result .quiz-pin-target:not([hidden])').waitFor();
  assert.equal(await host.locator('.memo-result .quiz-pin-marker').count(),2);
  assert.deepEqual(await host.locator('.memo-result .quiz-pin-legend .marker-name').allTextContents(),['Ada','Ben']);
  assert.equal(await host.locator('.closer-answer strong').innerText(),'3 Quadrate');
  assert.deepEqual(await host.locator('.closer-result-name').allTextContents(),['Ada','Ben']);
  assert.deepEqual(await host.locator('.closer-result-points').allTextContents(),['+3 P','+1 P']);
  assert.equal(await host.locator('.memo-choice-result.is-correct span').innerText(),'Rot ✓');
  assert.equal(await host.locator('.bluff-score').first().locator('b').innerText(),'9 P');
  // Ben is the only miss on the pin, so his pin is the closest miss (+1).
  await ada.locator('.memo-result .quiz-pin-target:not([hidden])').waitFor();assert.equal(await ada.locator('.memo-result .quiz-pin-marker').count(),1,'Players see only their own pin');
  assert.deepEqual(await ada.locator('.memo-own').allTextContents(),['Richtig! +3 Punkte','Richtig! +3 Punkte','Richtig! +3 Punkte']);
  await ben.locator('.memo-own').nth(2).waitFor();
  assert.deepEqual(await ben.locator('.memo-own').allTextContents(),['Am nächsten dran: +1 Punkt','Am nächsten dran: +1 Punkt','Keine Antwort.']);
  await shot(host,'reveal-desktop');await shot(ada,'reveal-mobile');
  await host.locator('[data-action="next"]').click();await host.getByText('Endplatzierung',{exact:true}).waitFor();
  assert.deepEqual(await host.locator('.bluff-final-ranking .bluff-score b').allTextContents(),['9 P','2 P']);
  // Projector only: the devices never get the picture, the beamer window shows it.
  const r=await rpc('memo_create',{p_round_count:1,p_question_ids:[Number(sql("select id from private.memo_questions where tasks->0->>'question' like 'Wie viele blaue%'"))]},true);
  await host.goto(base+'/apps/quiz-studio/memo/live.html?session='+r.session_id);await host.locator('.bluff-start-card').waitFor();
  const c=await page(false,{width:390,height:844});await c.goto(base+'/apps/quiz-studio/memo/student.html?code='+r.join_code);await c.locator('#playerName').fill('Cem');await c.locator('#joinForm [type="submit"]').click();await c.getByText('Wartelobby',{exact:true}).waitFor();
  await host.locator('.memo-display input[value="beamer"]').check();await host.waitForFunction(()=>window.__payloads.some(x=>x.name==='memo_host_state'&&x.payload.data?.display==='beamer'));
  const beamer=await page(true,{width:1280,height:720},contexts[0]);await beamer.goto(base+'/apps/quiz-studio/memo/live.html?session='+r.session_id+'&view=beamer');await beamer.locator('.beamer-screen').waitFor();
  await host.locator('[data-action="start"]').click();
  await beamer.locator('img.memo-picture').waitFor();await beamer.waitForFunction(()=>document.querySelector('img.memo-picture')?.naturalWidth>0);
  await c.getByText('Schau jetzt auf die Leinwand und präge dir das Bild ein!',{exact:true}).waitFor();
  assert.equal(await c.evaluate(()=>window.__payloads.filter(x=>x.name==='memo_player_image').length),0,'Devices never ask for the picture');
  await shot(beamer,'beamer-show');await shot(c,'beamer-only-mobile');
  await c.locator('#answerForm').waitFor({timeout:10000});
  assert.deepEqual(errors,[]);console.log('PASS: dashboard tile, picture collection with upload and three task kinds, saved game, timed display (disappears by itself), hidden picture and solutions, answers, reveal with pins, scoring, projector-only display');
 }catch(e){for(const c of contexts)for(const p of c.pages()){console.error('Page:',p.url(),await p.locator('#appMessage,[data-memo-status],#questionSaveState').allTextContents());await p.screenshot({path:path.join(output,'memo-failure-'+contexts.indexOf(c)+'-'+c.pages().indexOf(p)+'.png'),fullPage:true}).catch(()=>{});}throw e;}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
