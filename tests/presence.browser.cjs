// Away marker in the classic quiz: a student whose page is hidden turns blue in the teacher ranking and on the projector.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const owner='00000000-0000-4000-8000-000000000001';
let quiz={id:'mixed',title:'Gemischte Spielweisen',questions:[{id:'q1',type:'shortanswer',text:'Buzzer: Wie viel ist zwei plus zwei?',points:5,answers:['4']},{id:'q2',type:'shortanswer',text:'Schnellantwort: Zwei plus zwei?',points:5,answers:['4']},{id:'q3',type:'truefalse',text:'Klassisch: Die Erde ist rund.',points:3,correct:true,playMode:'classic'},{id:'q4',type:'single',text:'Welche Farbe hat der Himmel?',points:2,playMode:'classic',options:[{id:'o1',text:'Blau',correct:true},{id:'o2',text:'Grün',correct:false}]}]},session,people=[],entries=[],calls=[];
const state=()=>session.question_states[session.current_index]||{};
const rows=()=>entries.filter(r=>r.question_index===session.current_index).sort((a,b)=>a.submitted_at.localeCompare(b.submitted_at));
const away=new Set();
const ranks=()=>people.map(p=>({away:away.has(p.id),participant:p,score:entries.filter(r=>r.participant_id===p.id).reduce((sum,r)=>sum+r.awarded_points,0),answered:rows().some(r=>r.participant_id===p.id)}));
function revealNext(){const st=state(),next=rows().find(r=>!r.reviewed);st.active_response_id=next?.id||null;if(next)st.shown_ids.push(next.id);}
function rpc(name,args={}){
 calls.push({name,args});const st=session?state():{};
 if(name==='save_teacher_library'){quiz=structuredClone(args.p_payload.quizzes[0]);return {ok:true,revision:2};}
 if(name==='quiz_live_create'){session={id:'mode-session',owner_id:owner,quiz_title:quiz.title,quiz_snapshot:args.p_quiz,status:'lobby',join_code:'ABCDE',current_index:-1,question_states:args.p_quiz.questions.map(q=>({mode:q.playMode&&q.playMode!=='inherit'?q.playMode:'classic',opened_at:null,locked:false,revealed:false,shown_ids:[]})),updated_at:'created'};return {ok:true,session_id:session.id,title:quiz.title,join_code:'ABCDE'};}
 if(name==='quiz_live_teacher_state')return {ok:true,session,leaderboard:ranks(),responses:rows().map(r=>({...r,answer:st.shown_ids.includes(r.id)||st.mode==='classic'?r.answer:null}))};
 if(name==='quiz_live_start'){session.status='running';session.current_index=0;state().opened_at=new Date().toISOString();return {ok:true};}
 if(name==='classroom_join'){const person={id:'p'+(people.length+1),name:args.p_name};people.push(person);return {ok:true,session_id:session.id,participant_id:person.id,join_code:'ABCDE'};}
 if(name==='classroom_kick_player'){assert.equal(args.p_kind,'quiz');people=people.filter(p=>p.id!==args.p_player_id);entries=entries.filter(r=>r.participant_id!==args.p_player_id);return {ok:true};}
 if(name==='quiz_live_student_state_secure'){
  if(!people.some(p=>p.id===args.p_participant_id))return {ok:false,error:'INVALID_PARTICIPANT_TOKEN'};
  const q=structuredClone(session.quiz_snapshot.questions[session.current_index]||null),own=rows().find(r=>r.participant_id===args.p_participant_id)||null;
  if(q){delete q.text;if(!st.revealed){delete q.answers;delete q.correct;}}
  return {ok:true,status:session.status,title:quiz.title,current_index:session.current_index,question_count:quiz.questions.length,question:q,question_state:st,play_mode:st.mode,round_open:!!st.opened_at,locked:!!st.locked,revealed:!!st.revealed,own_response:own,elapsed_ms:own?Date.parse(own.submitted_at)-Date.parse(st.opened_at):null,leaderboard:ranks().map(r=>({name:r.participant.name,score:r.score,answered:r.answered}))};
 }
 if(name==='quiz_live_submit_response_secure'){
  assert(st.opened_at&&!st.locked);const own=rows().find(r=>r.participant_id===args.p_participant_id);
  if(own&&st.mode!=='classic')return {ok:true,already_submitted:true};
  if(own){own.answer=args.p_answer;return {ok:true};}
  entries.push({id:'r'+(entries.length+1),participant_id:args.p_participant_id,question_index:session.current_index,answer:args.p_answer,submitted_at:new Date(Date.now()+entries.length).toISOString(),is_correct:null,awarded_points:0,reviewed:false});if(st.mode!=='classic'&&!st.active_response_id)revealNext();return {ok:true};
 }
 if(name==='quiz_live_judge_entry'){
  assert.equal(st.active_response_id,args.p_response_id);const entry=rows().find(r=>r.id===args.p_response_id);entry.reviewed=true;entry.is_correct=args.p_correct;entry.awarded_points=args.p_correct?session.quiz_snapshot.questions[session.current_index].points:0;
  if(args.p_correct){st.winner_id=entry.participant_id;st.revealed=true;st.active_response_id=null;}else revealNext();return {ok:true};
 }
 if(name==='quiz_live_start_timer_at'){state().timer_deadline=new Date(Date.now()+args.p_seconds*1000).toISOString();return {ok:true};}
 if(name==='quiz_live_reveal_question'){st.locked=true;st.revealed=true;const q=session.quiz_snapshot.questions[session.current_index];for(const r of rows()){r.is_correct=q.type==='single'?!!q.options.find(o=>o.id===r.answer)?.correct:r.answer===q.correct;r.awarded_points=r.is_correct?q.points:0;r.reviewed=true;}return {ok:true};}
 if(name==='quiz_live_navigate_from'){assert(st.revealed);assert.equal(args.p_expected_index,session.current_index);session.current_index=args.p_target_index;if(!state().opened_at)state().opened_at=new Date().toISOString();return {ok:true};}
 if(name==='quiz_live_presence'){if(args.p_away)away.add(args.p_participant_id);else away.delete(args.p_participant_id);return {ok:true};}
 throw Error('Unexpected RPC '+name);
}
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://test').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+name);try{assert(file.startsWith(root+path.sep));res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file))}catch{res.writeHead(404);res.end()}});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox']}),context=await browser.newContext({viewport:{width:1280,height:900}}),errors=[];
 await context.exposeBinding('__modeCall',(_,name,args)=>{if(name==='library')return {data:{revision:1,payload:{quizzes:[quiz]}}};if(name==='session')return {data:session};return {data:rpc(name,args)};});
 await context.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'text/javascript',body:`window.supabase={createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'${owner}'}}}),getSession:async()=>({data:{session:{user:{id:'${owner}'}}}})},from:()=>({select(){return this},eq(){return this},maybeSingle:()=>window.__modeCall('library'),single:()=>window.__modeCall('session')}),rpc:(name,args)=>window.__modeCall(name,args)})}`}));
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 const teacher=await context.newPage();await teacher.goto(base+'/apps/quiz-studio/index.html');await teacher.locator('[data-action="open-quiz"]').click();
 const modes=teacher.locator('select[data-field="play-mode"]');assert.deepEqual(await modes.first().locator('option').allTextContents(),['Klassisch','Buzzer','Schnellantwort']);await modes.first().selectOption('buzzer');await modes.nth(1).selectOption('speed');await teacher.locator('#retryCloudSave').click();assert.equal(quiz.questions[1].playMode,'speed');
 await teacher.locator('[data-action="back-to-list"]').click();await teacher.locator('[data-action="live-quiz"]').click();await teacher.waitForURL('**/live.html?session=mode-session');
 assert.equal(await teacher.locator('dialog#liveModeDialog').count(),0);assert.equal(session.quiz_snapshot.defaultMode,undefined);assert(!(await teacher.locator('#app').innerText()).includes('Buzzer: Wie viel'));assert.equal(session.status,'lobby');
 const players=[];
 for(const name of ['Ada','Ben']){const page=await context.newPage();await page.setViewportSize({width:390,height:844});await page.goto(base+'/apps/quiz-studio/student.html?code=ABCDE');await page.locator('#studentName').fill(name);await page.locator('#joinForm button').click();await page.locator('.waiting').waitFor();players.push(page);}
 const [a]=players;
 const hide=async(page,hidden)=>page.evaluate(h=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>h?'hidden':'visible'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>h});document.dispatchEvent(new Event('visibilitychange'));},hidden);
 await teacher.locator('[data-action="start"]').click();
 const row=name=>teacher.locator('.ranking-panel .rank-item').filter({hasText:name});
 await row('Ada').waitFor();assert.equal(await teacher.locator('.rank-item.away').count(),0);assert.equal(await teacher.locator('.away-legend').count(),0);
 // Ada switches to another app: blue in the teacher ranking, with a legend; Ben stays as he is.
 await hide(a,true);
 await teacher.locator('.ranking-panel .rank-item.away').filter({hasText:'Ada'}).waitFor();
 assert.equal(await row('Ada').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(37, 99, 235)');
 assert.equal(await row('Ben').evaluate(el=>el.classList.contains('away')),false);
 await teacher.locator('.away-legend').getByText('Blau: hat die Quiz-Seite gerade verlassen').waitFor();
 // The projector shows it too.
 const [beamer]=await Promise.all([context.waitForEvent('page'),teacher.locator('[data-action="beamer"]').click()]);
 await beamer.locator('.beamer-side .rank-item.away').filter({hasText:'Ada'}).waitFor();
 assert.equal(await beamer.locator('.beamer-side .rank-item.away').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(37, 99, 235)');
 await beamer.locator('.beamer-side .away-legend').waitFor();
 await beamer.screenshot({path:path.join(output,'presence-beamer.png')});await teacher.screenshot({path:path.join(output,'presence-teacher.png'),fullPage:true});
 // Back on the page: blue disappears everywhere. Only changes are reported.
 await hide(a,false);
 await teacher.locator('.rank-item.away').waitFor({state:'detached'});await beamer.locator('.rank-item.away').waitFor({state:'detached'});
 assert.equal(await teacher.locator('.away-legend').count(),0);
 const reports=calls.filter(c=>c.name==='quiz_live_presence');
 assert.deepEqual(reports.map(c=>c.args.p_away),[false,false,true,false],'joins report "here", then one report per change');
 assert.equal(await a.locator('.away,.away-legend').count(),0,'Students never see the marker');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS: quiz away marker in teacher ranking and on the projector while the page is hidden, cleared on return');
 await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
