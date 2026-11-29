import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {normalizeChildPhoto,safeDraft} from '../lib/surveyData.js';
import {circlePhotoPlacement} from '../lib/titleCard.js';
import {previewTitlePhoto} from '../public/card-preview.js';

test('touch-slider input changes actual image dimensions and restored framing',async()=>{
 const elements=new Map();
 const el=id=>{
  if(!elements.has(id))elements.set(id,{value:'50',style:{},hidden:false,disabled:false,attrs:{},events:{},classList:{toggle(){}},addEventListener(name,fn){this.events[name]=fn;},getAttribute(name){return this.attrs[name];},set src(value){this.attrs.src=value;},removeAttribute(name){delete this.attrs[name];}});
  return elements.get(id);
 };
 const image=el('childPhotoPreview');image.naturalWidth=400;image.naturalHeight=400;image.parentElement={clientWidth:174,clientHeight:174};
 const context={window:{addEventListener(){},LifeLettersPhotoSaves:{clear(){}}},document:{getElementById:el},ResizeObserver:class{observe(){}},URL};
 vm.runInNewContext(await readFile(new URL('../public/child-photo.js',import.meta.url),'utf8'),context);
 let updated=0;const control=context.window.LifeLettersChildPhoto;
 control.init({isBlocked:()=>false,update:()=>updated++,confirmPermission:()=>true});
 control.restore({storagePath:'owned',photoUrl:'/photo',position:{x:50,y:50}});
 assert.equal(image.style.width,'174px');
 el('childPhotoZoom').value='2';el('childPhotoZoom').events.input();
 assert.equal(image.style.width,'348px');assert.equal(image.style.left,'-87px');
 el('childPhotoX').value='100';el('childPhotoX').events.input();assert.equal(image.style.left,'-174px');
 const saved=control.value();control.restore(saved);assert.equal(el('childPhotoZoom').value,2);assert.equal(image.style.width,'348px');
 el('resetChildPhotoFrame').events.click();assert.equal(image.style.width,'174px');assert.equal(control.value().position.zoom,1);assert.ok(updated>=3);
});

test('zoom survives draft normalization and produces matching screen/print framing',()=>{
 const survey={id:'my-set'},photos=[{id:'title',survey_id:'my-set',letter:'TITLE',storage_path:'surveys/my-set/TITLE/photo.jpg'}];
 const child={storagePath:photos[0].storage_path,position:{x:20,y:80,zoom:2.25}};
 const normalized=normalizeChildPhoto(child,survey,photos,true);
 assert.deepEqual(normalized.position,child.position);
 assert.deepEqual(safeDraft({letters:{},childPhoto:child},survey,photos).childPhoto.position,child.position);
 for(const zoom of [1,1.5,3])for(const [w,h]of[[400,400],[400,900],[1200,600]]){
  const p={x:20,y:80,zoom},print=circlePhotoPlacement(w,h,p),screen=previewTitlePhoto(w,h,p);
  assert.ok(Math.abs(print.width-screen.width)<1e-8);assert.ok(Math.abs(print.x-screen.x)<1e-8);
  assert.ok(Math.abs(screen.y-(414-print.y-print.height))<1e-8);
  assert.ok(print.width>=197.4*zoom-1e-8&&print.height>=197.4*zoom-1e-8);
 }
 for(const zoom of [0,4,NaN,'2'])assert.throws(()=>normalizeChildPhoto({...child,position:{...child.position,zoom}},survey,photos));
});
