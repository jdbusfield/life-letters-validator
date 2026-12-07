import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const context={window:{}};vm.runInNewContext(await readFile(new URL('../public/letter-completion.js',import.meta.url),'utf8'),context);
const {evaluate}=context.window.LifeLettersCompletion;
test('valid words stay incomplete without a stored photo, and losing a photo removes completion',()=>{
 const word={word:'apple',status:'valid',isDefault:false};
 assert.equal(evaluate(word).complete,false);assert.equal(evaluate(word).needsPhoto,true);
 assert.equal(evaluate({...word,photoUrl:'blob:temporary'}).complete,false);
 assert.equal(evaluate({...word,storagePath:'owned/photo.jpg'}).complete,true);
 assert.equal(evaluate({...word,storagePath:'owned/photo.jpg'},true).complete,false);
 assert.equal(evaluate({...word,status:'invalid',storagePath:'owned/photo.jpg'}).complete,false);
 assert.equal(evaluate({...word,isDefault:true}).complete,true);
});
