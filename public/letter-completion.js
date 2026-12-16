window.LifeLettersCompletion={
 evaluate(entry,busy=false){
  const complete=!!entry.isDefault || (entry.status==='valid' && !!entry.storagePath && !busy);
  const needsPhoto=!entry.isDefault && !!entry.word && !entry.storagePath;
  return {complete,needsPhoto,message:entry.isDefault?'Ready — default word and photo':busy?'Photo is saving…':needsPhoto?'Photo still needed':complete?'Ready — word and photo saved':entry.storagePath?'Photo saved — check your word':''};
 }
};
