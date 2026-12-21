/* Quiz · pin questions on a map (pinSource 'map'). Uses the outline map of Näher dran (closer/map.js, Leaflet,
   no tile server). mapTarget {lat,lng,view?,area?}: area null = one place (closest tips are correct),
   {type:'radius',km} = tips within the circle, {type:'country',id,name,rings} = tips inside the country. */
(function(root){
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const M=()=>root.CloserMap&&root.CloserMap.ready()?root.CloserMap:null;
 const num=(v,max)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=max;
 const isMap=q=>q?.type==='pin'&&q.pinSource==='map';
 // Picture pins from before the choice existed have a picture but no pinSource.
 const source=q=>q?.pinSource==='map'?'map':q?.pinSource==='image'||q?.media?.data||q?.media?.storedInIndexedDB?'image':'';
 const point=a=>!!a&&num(a.lat,85)&&num(a.lng,180);
 function valid(q){
  const t=q?.mapTarget;if(!point(t))return false;const a=t.area;
  if(!a)return true;if(a.type==='radius')return num(a.km,5000)&&a.km>=1;
  return a.type==='country'&&!!a.id&&Array.isArray(a.rings)&&a.rings.length>0;
 }
 const kinds={point:'Genau dieser Ort',radius:'Ort mit Umkreis',country:'Ein ganzes Land'};
 const help={point:'Richtig ist der Tipp, der dem Ort am nächsten liegt (bei Gleichstand alle gleich nahen Tipps).',radius:'Alle Tipps innerhalb des Umkreises sind richtig. Geeignet für Regionen, Gebirge, Seen …',country:'Alle Tipps im Land sind richtig. Klicke auf das Land (oder füge Koordinaten eines Orts darin ein).'};
 const kindOf=q=>q?.mapTarget?.area?.type||q?._pinMapKind||'point';
 function describe(q){
  const t=q?.mapTarget;if(!valid(q))return 'Noch kein Ort festgelegt.';const f=root.CloserMap?.format(t)||t.lat+', '+t.lng;
  return t.area?.type==='country'?'✓ Land: '+t.area.name:t.area?.type==='radius'?'✓ Umkreis '+Number(t.area.km).toLocaleString('de-DE')+' km um '+f:'✓ Ort: '+f;
 }
 // Answer text for the teacher list.
 function answerText(a){return point(a)?'Pin: '+(root.CloserMap?.format(a)||a.lat+', '+a.lng):'Kein Pin';}

 /* ---------- Editor ---------- */
 function sourceMarkup(q){
  const s=source(q),b=(v,icon,label)=>'<button type="button" class="pin-source-btn'+(s===v?' is-active':'')+'" data-pin-source="'+v+'" data-qid="'+esc(q.id)+'" aria-pressed="'+(s===v)+'">'+icon+' '+label+'</button>';
  return '<div class="pin-source" role="group" aria-label="Worauf wird der Pin gesetzt?"><span class="pin-source-label">Pin setzen auf:</span>'+b('image','🖼','Bild')+b('map','🗺','Karte')+'</div>'+(s?'':'<p class="pin-hint">Wähle zuerst, ob die Schüler den Pin auf ein eigenes Bild oder auf eine Karte ohne Beschriftungen setzen.</p>');
 }
 function editorMarkup(q){
  const k=kindOf(q),id=esc(q.id),km=q.mapTarget?.area?.type==='radius'?q.mapTarget.area.km:(q._pinMapKm||100);
  return '<section class="pin-map-editor" data-pin-map-editor="'+id+'"><fieldset class="pin-map-kinds"><legend>Was zählt als richtig?</legend>'+Object.entries(kinds).map(([v,l])=>'<label><input type="radio" name="pinMapKind-'+id+'" value="'+v+'" data-pin-map-kind'+(k===v?' checked':'')+'> '+l+'</label>').join('')+'</fieldset><p class="pin-map-help" data-pin-map-help>'+help[k]+'</p>'+
   '<label class="pin-map-radius"'+(k==='radius'?'':' hidden')+'>Umkreis in km <input type="number" min="1" max="5000" step="1" value="'+esc(km)+'" data-pin-map-km></label>'+
   '<label class="pin-map-coords">Koordinaten <input type="text" autocomplete="off" placeholder="z. B. 52.52, 13.405" data-pin-map-coords value="'+(point(q.mapTarget)&&k!=='country'?esc(q.mapTarget.lat+', '+q.mapTarget.lng):'')+'"></label>'+
   '<p class="pin-map-tip">Tipp: In Google Maps mit der rechten Maustaste auf den Ort klicken und die Zahlen oben im Menü anklicken – sie werden kopiert und können hier eingefügt werden. Oder in der Karte hineinzoomen und auf den Ort klicken.</p>'+
   '<div class="closer-map closer-map-edit" data-pin-map-slot="'+id+'"></div><p class="pin-map-state" data-pin-map-state role="status">'+esc(describe(q))+'</p>'+
   '<div class="pin-map-view"><button type="button" data-pin-map-view="use">Aktuellen Ausschnitt als Start verwenden</button><button type="button" data-pin-map-view="reset">Ganze Welt als Start</button></div><p class="pin-map-viewstate" data-pin-map-viewstate>'+(q.mapTarget?.view?'Startausschnitt: festgelegt. Die Schüler sehen zu Beginn genau diesen Ausschnitt.':'Startausschnitt: ganze Welt.')+'</p></section>';
 }
 // One editor map per question survives re-renders of the question list: its node moves into the new slot.
 const editors=new Map();
 function mountEditor(card,q,{save}){
  const C=M(),slot=card.querySelector('[data-pin-map-slot]');if(!C||!slot)return;
  const box=card.querySelector('[data-pin-map-editor]'),state=box.querySelector('[data-pin-map-state]'),coords=box.querySelector('[data-pin-map-coords]'),kmInput=box.querySelector('[data-pin-map-km]');
  let e=editors.get(q.id);
  if(!e){const node=document.createElement('div');node.className='closer-map closer-map-edit';const t=q.mapTarget;
   e={node,ed:C.editor(node,{view:t?.view||null,point:point(t)?t:null,onPick:p=>e.pick(p,false)}),feature:null};editors.set(q.id,e);
   if(t?.area?.type==='country')C.countryById(t.area.id).then(f=>{e.feature=f;e.draw(false);});}
  slot.replaceWith(e.node);requestAnimationFrame(()=>e.ed.map.invalidateSize());
  const target=()=>q.mapTarget||null;
  e.draw=fit=>{const t=target(),k=kindOf(q);if(k==='country')e.ed.area(e.feature?{type:'country',feature:e.feature}:{type:'country'},null,fit);else e.ed.area(k==='radius'&&t?.area?.type==='radius'?t.area:null,point(t)?t:null,fit);state.textContent=k==='country'&&!e.feature?'Noch kein Land gewählt.':describe(q);};
  const view=()=>q.mapTarget?.view??q._pinMapView??null;
  // Writes mapTarget once a place (or a country) is known; the chosen kind alone is kept on the draft only.
  e.pick=async(p,fromField)=>{
   const k=kindOf(q);if(!fromField&&coords)coords.value=p.lat+', '+p.lng;
   if(k==='country'){const f=await C.findCountry(p);if(!f){state.textContent='Dort liegt kein Land. Bitte auf ein Land klicken.';return;}e.feature=f;const c=C.center(f);q.mapTarget={lat:c.lat,lng:c.lng,view:view(),area:C.countryArea(f)};}
   else q.mapTarget={lat:p.lat,lng:p.lng,view:view(),area:k==='radius'?{type:'radius',km:Math.max(1,Math.min(5000,Math.round(Number(kmInput.value)||100)))}:null};
   if(fromField)e.ed.show(p);e.draw(fromField&&k==='country');save();
  };
  box.querySelectorAll('[data-pin-map-kind]').forEach(r=>r.onchange=()=>{const k=r.value;q._pinMapKind=k;
   box.querySelector('.pin-map-radius').hidden=k!=='radius';box.querySelector('[data-pin-map-help]').textContent=help[k];
   const t=target();
   if(k==='country'){e.feature=null;if(point(t)){q.mapTarget={...t,area:null};e.pick({lat:t.lat,lng:t.lng},false);}else q.mapTarget=null;}
   else if(t){q.mapTarget={...t,area:k==='radius'?{type:'radius',km:Math.max(1,Math.min(5000,Math.round(Number(kmInput.value)||100)))}:null};}
   if(t&&t.area?.type==='country'&&k!=='country'&&coords)coords.value=t.lat+', '+t.lng;
   e.draw(false);save();});
  if(kmInput)kmInput.oninput=()=>{q._pinMapKm=Number(kmInput.value);const t=target();if(t&&kindOf(q)==='radius'&&kmInput.value){q.mapTarget={...t,area:{type:'radius',km:Math.max(1,Math.min(5000,Math.round(Number(kmInput.value))))}};e.draw(false);save();}};
  if(coords)coords.oninput=()=>{const p=C.parse(coords.value);if(p)e.pick(p,true);else state.textContent=coords.value.trim()?'Koordinaten nicht erkannt. Beispiel: 52.52, 13.405':describe(q);};
  box.querySelectorAll('[data-pin-map-view]').forEach(b=>b.onclick=()=>{const use=b.dataset.pinMapView==='use',v=use?e.ed.view():null;if(!use)e.ed.start(null);
   q._pinMapView=v;if(q.mapTarget){q.mapTarget={...q.mapTarget,view:v};save();}
   box.querySelector('[data-pin-map-viewstate]').textContent=v?'Startausschnitt: festgelegt (Zoomstufe '+v.zoom.toLocaleString('de-DE')+'). Die Schüler sehen zu Beginn genau diesen Ausschnitt.':'Startausschnitt: ganze Welt.';});
  e.draw(false);
 }
 // Before saving: the kind, radius and start view chosen before the place exist only on the draft.
 // For the live snapshot: drop editor-only fields and the unused half of a question that was switched between picture and map.
 function clean(q){if(q?.type!=='pin')return q;const c={...q};delete c._pinMapKind;delete c._pinMapKm;delete c._pinMapView;
  if(c.pinSource==='map'){c.media=null;delete c.pinTarget;}else delete c.mapTarget;return c;}
 function forget(ids){for(const [id,e] of editors)if(!ids.includes(id)){e.ed.remove();e.node.remove();editors.delete(id);}}

 /* ---------- Playing ---------- */
 const key=(kind,idx,extra='')=>'quiz-'+kind+'-'+idx+(extra?'-'+extra:'');
 function slot(k,cls=''){return '<div class="closer-map quiz-pin-map '+cls+'" data-map-slot="'+k+'" data-map-class="quiz-pin-map '+cls+'"></div>';}
 // Student: tap to set the pin (the "Antwort abgeben" button sends it); after the reveal the solution and the own pin.
 function studentMarkup(q,idx,{revealed,answer}){
  if(revealed&&q.mapTarget)return legend(q,true)+slot(key('reveal',idx,point(answer)?'1':'0'));
  return slot(key('guess',idx))+'<p class="pin-hint">Tippe auf die Karte, um deinen Pin zu setzen. Zoomen mit zwei Fingern oder dem Mausrad.</p>';
 }
 function mountStudent(rootEl,q,idx,{revealed,answer,editable,onChange}){
  const C=M();if(!C)return;
  if(revealed&&q.mapTarget){const k=key('reveal',idx,point(answer)?'1':'0');C.drop([k]);C.reveal(rootEl,{key:k,target:q.mapTarget,results:point(answer)?[{id:'own',name:'Dein Pin',lat:answer.lat,lng:answer.lng}]:[],own:'own',names:false});return;}
  const k=key('guess',idx);C.drop([k]);C.guess(rootEl,{key:k,view:q.mapView||null,point:point(answer)?answer:null,locked:!editable,onPick:p=>onChange(p)});
 }
 // Teacher and projector: the start view while the class answers, then solution and every pin with names.
 function liveMarkup(q,idx,{revealed,responses=[],beamer=false}){
  const cls=beamer?'is-beamer':'';
  if(!revealed)return slot(key('live',idx),cls);
  return legend(q,false)+slot(key('result',idx,responses.length),cls);
 }
 function mountLive(rootEl,q,idx,{revealed,responses=[]}){
  const C=M();if(!C||!isMap(q))return;
  if(!revealed){const k=key('live',idx);C.drop([k]);C.guess(rootEl,{key:k,view:q.mapTarget?.view||null,point:null,locked:true});return;}
  const k=key('result',idx,responses.length);C.drop([k]);
  C.reveal(rootEl,{key:k,target:q.mapTarget,results:responses.filter(r=>point(r.answer)).map(r=>({id:r.id,name:r.name,lat:r.answer.lat,lng:r.answer.lng})),own:null,names:true});
 }
 function legend(q,student){const t=q.mapTarget?.area?.type;return '<p class="closer-map-legend"><span class="closer-legend-target"></span>'+(t==='country'?'Gesuchtes Land':t==='radius'?'Gesuchtes Gebiet':'Gesuchter Ort')+(student?'<span class="closer-legend-own"></span>Dein Pin':'<span class="closer-legend-guess"></span>Pins')+'</p>';}
 function drop(){M()?.drop([]);}
 root.QuizPinMap={isMap,source,valid,point,answerText,describe,sourceMarkup,editorMarkup,mountEditor,clean,forget,studentMarkup,mountStudent,liveMarkup,mountLive,drop};
})(typeof window!=='undefined'?window:globalThis);
