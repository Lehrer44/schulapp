/* Näher dran · Karte: country outlines without any labels (Natural Earth via world-atlas), drawn with Leaflet, no tile server.
   One map per purpose stays alive across re-renders: the view rebuilds its HTML often, so the map node is moved into the new slot. */
(function(){
 'use strict';
 const WORLD={lat:25,lng:10,zoom:2};
 // Resolve the outline file relative to this script, independent of the page that includes it.
 const base=document.currentScript?new URL('../vendor/countries-50m.json',document.currentScript.src).href:'../vendor/countries-50m.json';
 /* Shapes crossing the 180° meridian (eastern Russia, Fiji …) jump from +180 to −180 and would be drawn as a stripe
    across the whole map. Their longitudes are made continuous (e.g. 190°), and a copy shifted by 360° fills the other edge.
    Rings around a pole (Antarctica) do not close after unwrapping and stay as they are. */
 function unwrap(ring){let off=0;const out=[ring[0].slice()];for(let i=1;i<ring.length;i++){const d=ring[i][0]-ring[i-1][0];if(d>180)off-=360;else if(d<-180)off+=360;out.push([ring[i][0]+off,ring[i][1]]);}return off===0?out:ring;}
 function dateline(geo){
  for(const f of geo.features){const g=f.geometry;if(!g)continue;const polys=g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];const result=[];
   for(const poly of polys){const fixed=poly.map(unwrap),lngs=fixed.flat().map(p=>p[0]);result.push(fixed);
    if(Math.max(...lngs)>180)result.push(fixed.map(r=>r.map(p=>[p[0]-360,p[1]])));if(Math.min(...lngs)<-180)result.push(fixed.map(r=>r.map(p=>[p[0]+360,p[1]])));}
   if(polys.length)f.geometry={type:'MultiPolygon',coordinates:result};}
  return geo;
 }
 let land=null;
 function countries(){
  if(!land)land=fetch(base).then(r=>{if(!r.ok)throw Error('Karte konnte nicht geladen werden.');return r.json();}).then(topo=>dateline(topojson.feature(topo,topo.objects.countries))).catch(e=>{land=null;throw e;});
  return land;
 }
 const sea='#b9d3e6';
 function make(el,opts={}){
  const view=opts.view&&Number.isFinite(Number(opts.view.lat))?opts.view:WORLD;
  const map=L.map(el,{renderer:L.canvas({padding:.5}),minZoom:1,maxZoom:12,zoomSnap:.25,zoomDelta:.5,wheelPxPerZoomLevel:90,worldCopyJump:false,maxBounds:[[-88,-220],[88,220]],maxBoundsViscosity:.8,attributionControl:true,keyboard:true});
  map.attributionControl.setPrefix(false);map.attributionControl.addAttribution('Umrisse: Natural Earth');
  el.style.background=sea;
  map.setView([Number(view.lat),Number(view.lng)],Number(view.zoom)||WORLD.zoom);
  countries().then(geo=>{if(!map._container)return;L.geoJSON(geo,{interactive:false,style:{color:'#8f8a7d',weight:.8,fillColor:'#efe9dc',fillOpacity:1}}).addTo(map).bringToBack();}).catch(()=>{el.dataset.error='1';});
  return map;
 }
 const pinIcon=(cls,label)=>L.divIcon({className:'closer-pin '+cls,html:'<span></span>'+(label?'<b>'+label+'</b>':''),iconSize:[22,22],iconAnchor:[11,27]});
 // Persistent holders keyed by purpose; each owns a Leaflet map.
 const holders=new Map();
 function holder(key,build){
  let h=holders.get(key);
  if(!h){const node=document.createElement('div');node.className='closer-map';h={node,key,map:null,layers:null};holders.set(key,h);build(h);}
  return h;
 }
 function drop(keep){for(const [k,h] of holders)if(!keep.includes(k)){h.map?.remove();h.node.remove();holders.delete(k);}}
 // Put the holder's node into the [data-map-slot] of freshly rendered HTML.
 function place(root,h){const slot=root.querySelector('[data-map-slot="'+h.key+'"]');if(!slot)return;slot.replaceWith(h.node);h.node.classList.add('closer-map',...(slot.dataset.mapClass||'').split(' ').filter(Boolean));requestAnimationFrame(()=>h.map?.invalidateSize());}

 /* Player: tap to put the pin; the pin can be moved until the reveal. */
 function guess(root,{key,view,point,onPick}){
  const h=holder(key,h=>{
   h.map=make(h.node,{view});h.pin=null;
   h.set=p=>{if(!p){if(h.pin){h.pin.remove();h.pin=null;}return;}const ll=[Number(p.lat),Number(p.lng)];if(h.pin)h.pin.setLatLng(ll);else h.pin=L.marker(ll,{icon:pinIcon('is-own'),interactive:false,keyboard:false}).addTo(h.map);};
   h.map.on('click',e=>{const p={lat:Math.round(e.latlng.lat*1e5)/1e5,lng:Math.round(L.Util.wrapNum(e.latlng.lng,[-180,180],true)*1e5)/1e5};if(Math.abs(p.lat)>85)return;h.set(p);h.onPick?.(p);});
  });
  h.onPick=onPick;if(point!==undefined)h.set(point);
  place(root,h);return h;
 }

 /* Reveal: target plus every guess, zoomed so that all of them are visible. */
 function reveal(root,{key,target,results,own,names}){
  const h=holder(key,h=>{
   h.map=make(h.node,{});
   const group=L.featureGroup().addTo(h.map),points=[];
   for(const r of results||[]){if(r.lat===null||r.lat===undefined)continue;const ll=[Number(r.lat),Number(r.lng)];points.push(ll);
    L.polyline([ll,[Number(target.lat),Number(target.lng)]],{color:'#6b6b6b',weight:1.5,dashArray:'4 5',interactive:false}).addTo(group);
    L.marker(ll,{icon:pinIcon(r.id===own?'is-own':'is-guess',names?esc(r.name):''),title:r.name+': '+r.value+' km',keyboard:false}).addTo(group);}
   const t=[Number(target.lat),Number(target.lng)];points.push(t);
   L.marker(t,{icon:pinIcon('is-target',''),title:'Gesuchter Ort',zIndexOffset:1000,keyboard:false}).addTo(group);
   h.fit=()=>{h.map.invalidateSize();if(points.length>1)h.map.fitBounds(L.latLngBounds(points),{padding:[36,36],maxZoom:8,animate:false});else h.map.setView(t,6,{animate:false});};
  });
  place(root,h);requestAnimationFrame(()=>h.fit());return h;
 }

 /* Editor: click (or typed coordinates) sets the place, the current section can become the start view. */
 function editor(node,{view,point,onPick}){
  const map=make(node,{view});let pin=null;
  const set=p=>{if(!p){pin?.remove();pin=null;return;}const ll=[Number(p.lat),Number(p.lng)];if(pin)pin.setLatLng(ll);else pin=L.marker(ll,{icon:pinIcon('is-target',''),interactive:false,keyboard:false}).addTo(map);};
  if(point)set(point);
  map.on('click',e=>{const p={lat:Math.round(e.latlng.lat*1e5)/1e5,lng:Math.round(L.Util.wrapNum(e.latlng.lng,[-180,180],true)*1e5)/1e5};if(Math.abs(p.lat)>85)return;set(p);onPick?.(p);});
  return {map,set,show(p){set(p);map.setView([p.lat,p.lng],Math.max(map.getZoom(),5),{animate:false});},view(){const c=map.getCenter();return {lat:Math.round(c.lat*1e4)/1e4,lng:Math.round(L.Util.wrapNum(c.lng,[-180,180],true)*1e4)/1e4,zoom:Math.min(12,Math.max(1,Math.round(map.getZoom()*10)/10))};},start(v){map.setView(v?[v.lat,v.lng]:[WORLD.lat,WORLD.lng],v?v.zoom:WORLD.zoom);},remove(){map.remove();}};
 }

 /* "52.52, 13.405" (Google Maps), "52,52; 13,405", "52.52° N 13.405° E" or "33.87 S, 151.21 E". */
 function parse(text){
  const t=String(text||'').trim();if(!t)return null;
  const re=/(-?\d+(?:[.,]\d+)?)\s*°?\s*([NSEWOnsewo])?/g;const nums=[];let m;
  while((m=re.exec(t))&&nums.length<3){let v=Number(m[1].replace(',','.'));const d=(m[2]||'').toUpperCase();if(d==='S'||d==='W')v=-Math.abs(v);nums.push({v,d});}
  if(nums.length!==2)return null;
  let [a,b]=nums;if(a.d==='E'||a.d==='O'||a.d==='W'||b.d==='N'||b.d==='S')[a,b]=[b,a];
  const lat=a.v,lng=b.v;
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>85||Math.abs(lng)>180)return null;
  return {lat:Math.round(lat*1e5)/1e5,lng:Math.round(lng*1e5)/1e5};
 }
 function format(p){if(!p)return '';const f=(v,pos,neg)=>Math.abs(v).toLocaleString('de-DE',{maximumFractionDigits:4})+'° '+(v<0?neg:pos);return f(Number(p.lat),'N','S')+', '+f(Number(p.lng),'O','W');}
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 window.CloserMap={guess,reveal,editor,drop,parse,format,ready:()=>typeof L!=='undefined'&&typeof topojson!=='undefined'};
})();
