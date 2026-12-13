// Projector window of Manipulation, Wer würde eher, Näher dran and Ja oder Nein against the real PostgreSQL RPCs
// (test-only bridge, no live project). Run once per game: GAME=bluff|rather|closer|yesno PGDATABASE=<game>_tests.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const GAME=process.env.GAME;assert(['bluff','rather','closer','yesno'].includes(GAME),'GAME=bluff|rather|closer|yesno');
const teacher='11111111-1111-4111-8111-111111111111',lit=s=>"'"+String(s).replace(/'/g,"''")+"'";
function value(v){if(v==null)return 'null';if(Array.isArray(v))return 'array['+v.map(Number).join(',')+']::bigint[]';if(typeof v==='number'||typeof v==='boolean')return String(v);return lit(v);}
function sql(query){return execFileSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim().split('\n').filter(Boolean).at(-1);}
// Every public RPC is called with named arguments, as PostgREST does; host calls run as the teacher, the rest as anon.
function rpc(name,args={},host){
 if(!/^[a-z_]+$/.test(name))throw Error('bad name');
 const list=Object.entries(args).filter(([k])=>/^p_[a-z_]+$/.test(k)).map(([k,v])=>k+'=>'+value(v)).join(',');
 const out=sql('begin;'+(host?"select set_config('request.jwt.claim.sub',"+lit(teacher)+",true);set local role authenticated;":'set local role anon;')+'select public.'+name+'('+list+');commit;');
 return JSON.parse(out);
}
const TITLE={bluff:'Manipulation',rather:'Wer würde eher',closer:'Näher dran',yesno:'Ja oder Nein'}[GAME];
(async()=>{
 sql('insert into auth.users(id) values('+lit(teacher)+') on conflict do nothing');
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){let raw='';for await(const c of req)raw+=c;const {name,args={},host}=JSON.parse(raw);res.setHeader('Content-Type','application/json');try{res.end(JSON.stringify({data:rpc(name,args,host)}));}catch(e){res.end(JSON.stringify({error:{message:String(e.message).split('\n')[0]}}));}return;}
  const url=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+url);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));}catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox']}),errors=[];
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addInitScript(()=>{window.supabase={createClient:()=>({from(){const q={select(){return q},eq(){return q},async maybeSingle(){return {data:null}}};return q;},auth:{async getUser(){return {data:{user:{id:'11111111-1111-4111-8111-111111111111'}}}}},async rpc(name,args){const r=await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args,host:true})});return r.json();},channel(){const c={on(){return c},subscribe(cb){cb('SUBSCRIBED');return c;}};return c;},removeChannel(){}})};});
 await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:''}));
 context.on('page',p=>{p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());});
 try{
  // One-round game with 15 players (long names), created and joined through the real RPCs.
  const game=GAME==='yesno'?rpc('yesno_create',{p_request_id:'22222222-2222-4222-8222-222222222222',p_game_id:null,p_rounds:1,p_seconds:120,p_exact:3,p_near:1,p_packs:null},true):rpc(GAME+'_create',{p_round_count:1,p_question_ids:null},true);
  assert(game.ok,JSON.stringify(game));const sid=game.session_id,code=game.join_code;
  const players=[];for(let i=0;i<15;i++){const t=('abcdef0123456789'[i]).repeat(64);const j=rpc(GAME+'_join',{p_code:code,p_name:'Kind mit langem Namen '+(i+1),p_token:t});assert(j.ok,JSON.stringify(j));players.push({id:j.player_id,token:t});}
  if(GAME==='yesno')for(const p of players)rpc('yesno_ready',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_ready:true});
  const host=await context.newPage();await host.goto(base+'/apps/quiz-studio/'+GAME+'/live.html?session='+sid);
  await host.locator('[data-action="beamer"]').waitFor();
  const [beamer]=await Promise.all([context.waitForEvent('page'),host.locator('[data-action="beamer"]').click()]);
  await beamer.locator('.beamer-code').waitFor();assert.equal(await beamer.locator('.beamer-code').innerText(),code);
  const check=async(label,shot)=>{
   await beamer.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'));
   await beamer.screenshot({path:path.join(output,'party-beamer-'+GAME+'-'+shot+'.png')});
   assert.equal(await beamer.locator(':is(button,a[href],select,input,textarea):visible').count(),0,label+': no controls on the projector');
   const r=await beamer.evaluate(()=>{const bad=[...document.querySelectorAll('[data-fit]')].filter(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1).map(el=>el.className);return {bad,scroll:document.documentElement.scrollHeight>innerHeight+1||document.documentElement.scrollWidth>innerWidth+1};});
   assert.deepEqual(r,{bad:[],scroll:false},label+': everything fits without scrolling');
  };
  await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-name').length===15);
  await host.locator('[data-action="beamer-close"]').waitFor();
  await check('Lobby','lobby');
  // Start from the laptop; players act through the server; the projector follows.
  await host.locator('[data-action="start"]').first().click();
  await beamer.locator('.beamer-question-text').waitFor();
  const round=()=>Number(sql("select round_index from private."+GAME+"_sessions where id="+lit(sid)));
  if(GAME==='bluff'){for(const [i,p] of players.entries())assert(rpc('bluff_submit',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_round:0,p_answer:'Erfundene Antwort '+(i%5)}).ok);}
  if(GAME==='rather'){for(const [i,p] of players.entries())assert(rpc('rather_vote',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_round:0,p_target_id:players[i%4].id}).ok);}
  if(GAME==='closer'){for(const [i,p] of players.entries())assert(rpc('closer_guess',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_round:0,p_value:String(10+i*7)}).ok);}
  if(GAME==='yesno'){for(const [i,p] of players.entries())assert(rpc('yesno_submit',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_round:0,p_answer:i%2===0,p_estimate:i%15}).ok);}
  await beamer.waitForTimeout(2600);await check('Round','round');
  // Resolve the round from the laptop.
  if(GAME==='bluff'){
   await host.locator('[data-action="show_answers"]').click();await beamer.locator('.bluff-option').first().waitFor();
   const truth=sql("select id from private.bluff_options where session_id="+lit(sid)+" and is_truth");
   for(const p of players)rpc('bluff_vote',{p_session_id:sid,p_player_id:p.id,p_token:p.token,p_round:0,p_option_id:truth});
   await beamer.waitForTimeout(2600);await check('Vote','vote');
   await host.locator('[data-action="reveal"]').click();await beamer.locator('.bluff-option.revealed').first().waitFor();
  }
  if(GAME==='rather'){
   await host.locator('[data-action="show_bars"]').click();await host.locator('[data-action="reveal-result"]').first().waitFor();
   await beamer.locator('.rather-result').first().waitFor();assert.equal(await beamer.locator('[data-action="reveal-result"]').count(),0,'No reveal buttons on the projector');
   await host.locator('[data-action="reveal-result"]').first().click();await beamer.locator('.rather-result.is-revealed').first().waitFor();
   await check('Bars','bars');
   await host.locator('[data-action="reveal"]').click();await beamer.locator('.rather-voter').first().waitFor();
  }
  if(GAME==='closer'){await host.locator('[data-action="reveal"]').click();await beamer.locator('.closer-answer').waitFor();}
  if(GAME==='yesno'){await host.locator('[data-action="evaluate"]:enabled').click();await beamer.locator('.yn-result-total').waitFor();}
  await beamer.waitForTimeout(600);await check('Result','result');
  await beamer.setViewportSize({width:1366,height:600});await beamer.waitForTimeout(400);await check('Short laptop window','short');await beamer.setViewportSize({width:1280,height:900});
  // To the final ranking.
  await host.locator('[data-action="next"]').first().click();
  if(GAME==='bluff'||GAME==='rather'||GAME==='closer')await host.waitForTimeout(300);
  await beamer.locator('.beamer-final').waitFor({timeout:15000}).catch(async()=>{await host.locator('[data-action="next"]').first().click();await beamer.locator('.beamer-final').waitFor();});
  assert.equal(await beamer.locator('.beamer-final :is(.bluff-score,.yn-lobby-score)').count(),15);await check('Final','final');
  // Closing from the laptop.
  await Promise.all([beamer.waitForEvent('close'),host.locator('[data-action="beamer-close"]').click()]);
  await host.locator('[data-action="beamer"]').waitFor();
  assert.equal(round(),0);assert.deepEqual(errors,[]);
  console.log('PASS: '+TITLE+' projector window: lobby with 15 names, round, result and final ranking without controls and without scrolling, short window, closing');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
