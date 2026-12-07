(()=>{
 const script=document.currentScript;
 const base=script?.dataset.origin||new URL(script?.src||location.href).origin;
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 async function sounds(root){
  if(root.dataset.llReady)return;root.dataset.llReady="true";
  try{
   const response=await fetch(base+'/api/letter-data');if(!response.ok)throw Error();const data=await response.json();
   root.innerHTML='<div class="ll-reference-grid">'+Object.keys(data.wordSuggestions).map(letter=>{
    const shown=letter==='Q'?'qu':letter.toLowerCase(),file=letter==='Q'?'qu':letter.toLowerCase();
    return `<article class="ll-reference-letter"><h2>${shown}</h2><p class="ll-reference-sound">${esc(data.letterHints[letter])}</p><audio controls preload="none" aria-label="Listen to the ${shown} sound" src="${base}/audio/phonemes/${file}.wav?v=20261206">Your browser does not support audio.</audio><h3>Word ideas</h3><p>${data.wordSuggestions[letter].map(esc).join(' · ')}</p>${data.letterTips[letter]?`<details><summary>Tips for this sound</summary><p>${esc(data.letterTips[letter])}</p></details>`:''}</article>`;
   }).join('')+'</div>';
   root.addEventListener('play',event=>root.querySelectorAll('audio').forEach(audio=>{if(audio!==event.target)audio.pause();}),true);
  }catch{root.innerHTML=`<p>We couldn’t load the sounds just now. <a href="${base}/letter-sounds.html">Open the sounds reference</a> or refresh to try again.</p>`;}
 }
 function examples(root){
  if(root.dataset.llReady)return;root.dataset.llReady="true";
  const sets=[{id:'niko',label:root.dataset.nikoLabel||'Niko’s blue set'},{id:'reilly',label:root.dataset.reillyLabel||'Reilly’s pink set'}];
  root.innerHTML=sets.map((set,index)=>`<section class="ll-example-set" aria-label="${esc(set.label)}"><div class="ll-example-heading"><h3>${esc(set.label)}</h3><div><button type="button" data-move="-1" aria-label="Previous card in ${esc(set.label)}">←</button><button type="button" data-move="1" aria-label="Next card in ${esc(set.label)}">→</button></div></div><p>Swipe or scroll through a–z. Tap “Show back” to see the parent script.</p><div class="ll-example-track" tabindex="0" role="region" aria-label="26 letter cards, ${esc(set.label)}">${[...'abcdefghijklmnopqrstuvwxyz'].map((letter,i)=>{const slot=String(i+1).padStart(2,'0'),label=letter==='q'?'qu':letter;return `<article class="ll-example-card"><h4>${label}</h4><img src="${base}/examples/${set.id}/${slot}-front.webp" data-front="${base}/examples/${set.id}/${slot}-front.webp" data-back="${base}/examples/${set.id}/${slot}-back.webp" data-side="front" width="612" height="792" loading="lazy" decoding="async" alt="${esc(set.label)}, ${label} card front"><button type="button" data-flip aria-pressed="false" aria-label="Show back of ${label} card in ${esc(set.label)}">Show back</button></article>`;}).join('')}</div></section>`).join('');
  root.addEventListener('click',event=>{
   const flip=event.target.closest('[data-flip]');if(flip){const img=flip.parentElement.querySelector('img'),back=img.dataset.side==='front';img.src=back?img.dataset.back:img.dataset.front;img.dataset.side=back?'back':'front';img.alt=img.alt.replace(/(front|back)$/u,img.dataset.side);flip.textContent=back?'Show front':'Show back';flip.setAttribute('aria-pressed',String(back));flip.setAttribute('aria-label',flip.textContent+' of '+flip.parentElement.querySelector('h4').textContent+' card');return;}
   const move=event.target.closest('[data-move]');if(move){const track=move.closest('section').querySelector('.ll-example-track');track.scrollBy({left:Number(move.dataset.move)*(track.querySelector('article').getBoundingClientRect().width+20),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
  });
 }
 document.querySelectorAll('[data-ll-sounds]').forEach(sounds);
 document.querySelectorAll('[data-ll-examples]').forEach(examples);
 document.querySelectorAll('[data-ll-purchase]').forEach(button=>button.addEventListener('click',()=>{
  const form=document.querySelector('form.ll-order'),quantity=document.querySelector('form.ll-order input[name="quantity"]');
  if(!form){location.href=button.dataset.fallback||'/products/lowercase-letters-deck';return;}
  if(quantity&&!quantity.checkValidity()){quantity.reportValidity();quantity.focus();return;}
  const submit=form.querySelector('button[type="submit"]');if(submit&&!submit.disabled){button.disabled=true;form.requestSubmit(submit);}
 }));
})();
