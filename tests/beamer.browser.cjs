// Projector window (live.html?view=beamer) and compact teacher controls, against the same mocked RPCs as quiz-modes.browser.cjs.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const owner='00000000-0000-4000-8000-000000000001';
let quiz={id:'mixed',title:'Gemischte Spielweisen',questions:[{id:'q1',type:'shortanswer',text:'Buzzer: Wie viel ist zwei plus zwei?',points:5,answers:['4']},{id:'q2',type:'shortanswer',text:'Schnellantwort: Zwei plus zwei?',points:5,answers:['4']},{id:'q3',type:'truefalse',text:'Klassisch: Die Erde ist rund.',points:3,correct:true,playMode:'classic'},{id:'q4',type:'single',text:'Welche Farbe hat der Himmel?',points:2,playMode:'classic',options:[{id:'o1',text:'Blau',correct:true},{id:'o2',text:'Grün',correct:false}]}]},session,people=[],entries=[],calls=[];
const state=()=>session.question_states[session.current_index]||{};
const rows=()=>entries.filter(r=>r.question_index===session.current_index).sort((a,b)=>a.submitted_at.localeCompare(b.submitted_at));
const ranks=()=>people.map(p=>({participant:p,score:entries.filter(r=>r.participant_id===p.id).reduce((sum,r)=>sum+r.awarded_points,0),answered:rows().some(r=>r.participant_id===p.id)}));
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
 // Without the projector window nothing changes: the normal board plus one extra header button.
 assert.equal(await teacher.locator('.presenter-layout').count(),0);
 assert.equal((await teacher.locator('[data-action="beamer"]').innerText()).trim(),'Beamer-Fenster');
 const [beamer]=await Promise.all([context.waitForEvent('page'),teacher.locator('[data-action="beamer"]').click()]);
 await beamer.locator('.beamer-code').waitFor();assert.equal(new URL(beamer.url()).searchParams.get('view'),'beamer');
 assert.equal(await beamer.locator('.beamer-code').innerText(),'ABCDE');await beamer.locator('.beamer-qr :is(canvas,img):visible').first().waitFor();
 const noControls=async()=>assert.equal(await beamer.locator(':is(button,a[href],select,input):visible').count(),0,'The projector shows no controls');
 // Nothing is cut off and nothing scrolls: every area fits its box, every listed element lies inside the window.
 const fits=async label=>{const r=await beamer.evaluate(()=>{const bad=[...document.querySelectorAll('[data-fit]')].filter(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1).map(el=>el.className);const out=[...document.querySelectorAll('.beamer-stage :is(.rank-item,.beamer-name,.answer-board,.beamer-question-text,.beamer-code,.beamer-qr)')].filter(el=>{const b=el.getBoundingClientRect();return b.bottom>innerHeight+1||b.right>innerWidth+1||b.top<-1||b.left<-1;}).length;return {bad,out,scroll:document.documentElement.scrollHeight>innerHeight+1};});assert.deepEqual(r,{bad:[],out:0,scroll:false},label);};
 await noControls();
 // The teacher window switches to compact controls: no preview, no extra feedback tile.
 await teacher.locator('.presenter-start').waitFor();
 assert.equal(await teacher.locator('.beamer-preview,.presenter-feedback').count(),0);
 assert.equal((await teacher.locator('[data-action="beamer-close"]').innerText()).trim(),'Beamer schließen');
 const players=[];
 for(const name of ['Ada','Ben']){const page=await context.newPage();await page.setViewportSize({width:390,height:844});await page.goto(base+'/apps/quiz-studio/student.html?code=ABCDE');await page.locator('#studentName').fill(name);await page.locator('#joinForm button').click();await page.locator('.waiting').waitFor();players.push(page);}
 const [a,b]=players;
 for(let i=1;i<=13;i++)people.push({id:'x'+i,name:'Kind mit langem Namen '+i});
 await beamer.waitForFunction(()=>document.querySelectorAll('.beamer-name').length===15);await fits('Lobby with 15 names');
 // The compact view stays put: no switching back and forth while the projector window is open.
 const flips=await teacher.evaluate(()=>new Promise(resolve=>{let n=0;const o=new MutationObserver(()=>{if(!document.querySelector('.presenter-layout'))n++;});o.observe(document.getElementById('app'),{childList:true,subtree:true});setTimeout(()=>{o.disconnect();resolve(n);},7000);}));
 assert.equal(flips,0,'Teacher view never left the compact layout');
 await beamer.screenshot({path:path.join(output,'beamer-lobby.png')});
 // Buzzer question.
 await teacher.locator('[data-action="start"]').click();
 await beamer.locator('.beamer-question-text').getByText('Buzzer: Wie viel ist zwei plus zwei?').waitFor();
 assert(await beamer.locator('.beamer-question-text').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=36,'Large question text');
 await noControls();
 await teacher.locator('[data-action="timer"]').click();await beamer.waitForFunction(()=>/^\d+$/.test(document.querySelector('.beamer-timer')?.textContent||''));
 await a.waitForFunction(()=>document.querySelector('#buzzButton')&&!document.querySelector('#buzzButton').disabled);await a.locator('#buzzButton').click();
 await beamer.locator('.beamer-race.is-active').getByText('Ada').waitFor();
 await teacher.locator('[data-action="judge-correct"]').click();await beamer.getByText('hat richtig geantwortet.').waitFor();
 // Quick answer: the laptop shows the answer to judge it; the projector only names who is called.
 await teacher.locator('[data-action="next"]').click();
 await a.waitForFunction(()=>document.querySelector('#shortAnswer')&&!document.querySelector('#shortAnswer').disabled);await a.locator('#shortAnswer').fill('Geheim falsch');await a.locator('#submitAnswer').click();
 await teacher.waitForFunction(()=>document.querySelector('.race-active .race-answer')?.textContent==='Geheim falsch');
 await beamer.locator('.beamer-race.is-active').getByText('Ada').waitFor();
 assert(!(await beamer.locator('#app').innerText()).includes('Geheim falsch'),'No foreign answer on the projector before it is judged');
 await teacher.locator('[data-action="judge-correct"]').click();
 // True/false: the laptop lists both options with who chose them; the projector shows neither names nor the solution.
 await teacher.locator('[data-action="next"]').click();
 await teacher.locator('.presenter-option[data-option-id="true"]').waitFor();
 assert.deepEqual(await teacher.locator('.presenter-option-label').allTextContents(),['Wahr ✓','Falsch']);
 await a.waitForFunction(()=>!!document.querySelector('input[value="true"]')&&!document.querySelector('input[value="true"]').disabled);await a.locator('input[value="true"]').check();await a.locator('#submitAnswer').click();
 await teacher.locator('.presenter-option[data-option-id="true"] .presenter-name').getByText('Ada').waitFor();
 await beamer.locator('.beamer-question-text').getByText('Klassisch: Die Erde ist rund.').waitFor();
 assert(!(await beamer.locator('.beamer-main').innerText()).includes('Ada'),'No names next to the options on the projector before the reveal');
 assert.equal(await beamer.locator('.correct-note,.answer-board.correct,.response-row').count(),0,'No solution before the reveal');
 await teacher.locator('[data-action="reveal"]').click();
 await beamer.locator('.correct-note').getByText('Lösung: Wahr').waitFor();
 // Single choice: names behind each option on the laptop as answers arrive, green or red after the reveal.
 await teacher.locator('[data-action="next"]').click();
 await teacher.locator('.presenter-option[data-option-id="o1"]').waitFor();
 for(const [page,value] of [[a,'o1'],[b,'o2']]){await page.waitForFunction(v=>!!document.querySelector('input[value="'+v+'"]')&&!document.querySelector('input[value="'+v+'"]').disabled,value);await page.locator('input[value="'+value+'"]').check();await page.locator('#submitAnswer').click();}
 await teacher.locator('.presenter-option[data-option-id="o2"] .presenter-name').getByText('Ben').waitFor();
 assert.deepEqual(await teacher.locator('.presenter-option[data-option-id="o1"] .presenter-name').allTextContents(),['Ada']);
 assert.equal(await teacher.locator('.presenter-count').innerText(),'2 von 15 haben geantwortet');
 await beamer.locator('.beamer-question-text').getByText('Welche Farbe hat der Himmel?').waitFor();
 assert.equal(await beamer.locator('.answer-board').count(),2,'Options on the projector');assert.equal(await beamer.locator('.answer-name').count(),0,'No names on the projector before the reveal');
 await teacher.screenshot({path:path.join(output,'beamer-teacher-question.png'),fullPage:true});
 await teacher.locator('[data-action="reveal"]').click();
 await beamer.locator('.answer-board.correct').waitFor();await teacher.locator('.presenter-name.wrong').getByText('Ben').waitFor();
 // All 15 players are in the projector ranking, without scrolling; also in a short window on the laptop screen.
 assert.equal(await beamer.locator('.beamer-side .rank-item').count(),15);await fits('Question with 15 players');
 await beamer.screenshot({path:path.join(output,'beamer-revealed.png')});
 await beamer.setViewportSize({width:1366,height:600});await beamer.waitForTimeout(300);await fits('Short laptop window');
 await beamer.screenshot({path:path.join(output,'beamer-short-window.png')});
 await beamer.setViewportSize({width:1280,height:900});
 // End: final ranking with everyone.
 await teacher.locator('[data-action="next"]').click();await beamer.locator('.beamer-final-ranking').waitFor();
 assert.equal(await beamer.locator('.beamer-final-ranking .rank-item').count(),15);await fits('Final ranking');
 await beamer.screenshot({path:path.join(output,'beamer-final.png')});
 // Closing from the laptop closes the projector and restores the normal board.
 await Promise.all([beamer.waitForEvent('close'),teacher.locator('[data-action="beamer-close"]').click()]);
 await teacher.locator('.presenter-layout').waitFor({state:'detached'});await teacher.locator('[data-action="beamer"]').waitFor();
 // Closing the projector window itself also restores the normal board.
 const [again]=await Promise.all([context.waitForEvent('page'),teacher.locator('[data-action="beamer"]').click()]);
 await again.locator('.beamer-final-ranking').waitFor();await teacher.locator('.presenter-layout').waitFor();
 await again.close();await teacher.locator('.presenter-layout').waitFor({state:'detached',timeout:10000});
 // A teacher reload while the projector stays open finds the projector again.
 const [third]=await Promise.all([context.waitForEvent('page'),teacher.locator('[data-action="beamer"]').click()]);
 await third.locator('.beamer-final-ranking').waitFor();await teacher.reload();await teacher.locator('.presenter-layout').waitFor();await third.close();
 await teacher.setViewportSize({width:390,height:844});await teacher.locator('.presenter-layout').waitFor({state:'detached',timeout:10000});assert(await teacher.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS: projector window without controls, stable compact controls with answers and names, secret names and solutions until the reveal, all 15 players without scrolling, short window fits, closing and reload');
 await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
