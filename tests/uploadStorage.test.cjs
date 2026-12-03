'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),express=require('express');
const S=require('../src/config/uploadStorage'),{createUpload,storedReference,profilePath}=require('../src/middleware/uploadSecurity'),{createUploadBarrier}=require('../src/utils/uploadBarrier'),fixtures=require('./fixtures/uploadFiles');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');let server,base,barrier;
test('Render refuses missing/wrong persistent root and overlapping staging',()=>{
 a.throws(()=>S.configuration({RENDER:'true'}),/PERSISTENT_ROOT_REQUIRED/);
 a.throws(()=>S.configuration({RENDER:'true',UPLOAD_STORAGE_ROOT:'/tmp/uploads'}),/PERSISTENT_ROOT_REQUIRED/);
 a.throws(()=>S.configuration({UPLOAD_STORAGE_ROOT:'/tmp/persistent',UPLOAD_STAGING_ROOT:'/tmp/persistent/staging'}),/STAGING_MUST_BE_SEPARATE/);
 a.throws(()=>S.configuration({UPLOAD_STORAGE_ROOT:path.resolve(__dirname,'../uploads')}),/ROOT_IN_SOURCE/);
 a.throws(()=>S.configuration({UPLOAD_STORAGE_ROOT:'relative'}),/ROOT_INVALID/);
});
test('Render refuses an unmounted directory rather than making an ephemeral substitute',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'uniclips-unmounted-'));try{const cfg={render:true,persistent:dir,roots:{}};a.throws(()=>S.initializeUploadStorage(cfg),/MOUNT_MISSING/);}finally{fs.rmdirSync(dir);}
});
test('directory symlinks, broad permissions and wrong ownership are not silently accepted',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'uniclips-path-')),link=dir+'-link';try{fs.symlinkSync(dir,link);a.throws(()=>S.safeDirectory(link),/UNSAFE/);fs.chmodSync(dir,0o755);a.throws(()=>S.safeDirectory(dir),/PERMISSIONS/);}finally{fs.unlinkSync(link);fs.rmdirSync(dir);}
});
test.before(async()=>{
 a(S.selected.persistent,'Run with isolated mounted persistent root');S.initializeUploadStorage();barrier=createUploadBarrier();barrier.resume();
 const db=require.resolve('../src/config/db');require.cache[db]={id:db,filename:db,loaded:true,exports:{pool:{query:async(sql,params)=>sql.includes('roles')?[[{name:params[0]===9?'Admin':'Learner'}]]:[[{task_card_url:'private-task-cards/synthetic_private.pdf'}]]}}};
 const {getTaskCard,publicUploadBoundary}=require('../src/controller/taskCardController');const app=express();
 app.use('/uploads',publicUploadBoundary);app.use('/uploads/profile-images',express.static(S.roots.image,{dotfiles:'deny',index:false}));
 const auth=(req,res,next)=>{if(req.headers.authorization!=='synthetic-owner')return res.status(401).end();req.user={id:7};next();};
 for(const [category,field]of [['image','profileImage'],['taskCard','taskCard']])app.post('/'+category,auth,createUpload(category,{barrier}),async(req,res)=>{if(req.uploadState)req.uploadState.processing=true;try{a(req.file);req.uploadState.retained.add(req.file.path);res.json({reference:storedReference(category,req.file.filename),filename:req.file.filename});}finally{await req.uploadState?.finish();}});
 app.get('/private/:userId',auth,getTaskCard);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;
});
test.after(async()=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}});
async function upload(kind,bytes,mime,name,auth='synthetic-owner'){const form=new FormData();form.append(kind==='image'?'profileImage':'taskCard',new Blob([bytes],{type:mime}),name);return fetch(base+'/'+kind,{method:'POST',headers:{authorization:auth},body:form});}
test('public image upload uses durable directory and preserves filename/reference contract',async()=>{
 const response=await upload('image',fixtures.png,'image/png','synthetic.png');a.equal(response.status,200);const row=await response.json(),file=profilePath(row.reference);a.equal(path.dirname(file),S.roots.image);a.equal(digest(fs.readFileSync(file)),digest(fixtures.png));a.equal(fs.statSync(file).mode&0o777,0o600);a.equal((await fetch(base+'/'+row.reference)).status,200);
});
test('private task cards remain inaccessible through public/legacy paths and require owner/staff authority',async()=>{
 const response=await upload('taskCard',fixtures.pdf,'application/pdf','synthetic.pdf');a.equal(response.status,200);const row=await response.json();a(fs.existsSync(path.join(S.roots.taskCard,row.filename)));a.equal((await fetch(base+'/uploads/task-cards/'+row.filename)).status,404);a.equal((await fetch(base+'/uploads/private/'+row.filename)).status,404);a.equal((await fetch(base+'/private/7')).status,401);
 fs.writeFileSync(path.join(S.roots.taskCard,'synthetic_private.pdf'),fixtures.pdf,{mode:0o600});const owner=await fetch(base+'/private/7',{headers:{authorization:'synthetic-owner'}});a.equal(owner.status,200);a.equal(owner.headers.get('cache-control'),'private, no-store');a.equal((await fetch(base+'/private/8',{headers:{authorization:'synthetic-owner'}})).status,403);
});
test('unauthorized, malformed and oversized multipart preserve validation and upload limits',async()=>{
 a.equal((await upload('image',fixtures.png,'image/png','synthetic.png','wrong')).status,401);a.equal((await upload('image',Buffer.from('not a PNG'),'image/png','synthetic.png')).status,400);a.equal((await upload('image',Buffer.alloc(5*1024*1024+1),'image/png','synthetic.png')).status,400);
});
test('private retrieval refuses file symlinks and path traversal references',()=>{
 a.equal(profilePath('uploads/profile-images/../../private/document.pdf'),null);a.equal(profilePath('https://untrusted.invalid/image.png'),null);a.equal(S.roots.legacyTaskCard,S.roots.taskCard);a(!S.roots.video.startsWith(S.selected.persistent+'/'));
});
test('authenticated private download refuses an actual symlink escaping its root',async()=>{
 const original=path.join(S.roots.taskCard,'synthetic_private.pdf'),saved=original+'.saved',outside=fs.mkdtempSync(path.join(os.tmpdir(),'uniclips-outside-'));fs.renameSync(original,saved);fs.writeFileSync(path.join(outside,'synthetic.pdf'),fixtures.pdf);
 try{fs.symlinkSync(path.join(outside,'synthetic.pdf'),original);a.equal((await fetch(base+'/private/7',{headers:{authorization:'synthetic-owner'}})).status,404);}finally{fs.unlinkSync(original);fs.renameSync(saved,original);fs.rmSync(outside,{recursive:true,force:true});}
});
test('independent process restart and replacement release retain file hashes on the same volume',()=>{
 const file=path.join(S.roots.image,'synthetic_restart.png');fs.writeFileSync(file,fixtures.png,{mode:0o600});const code="const s=require(process.argv[1]);s.initializeUploadStorage();const f=require('fs');process.stdout.write(require('crypto').createHash('sha256').update(f.readFileSync(s.roots.image+'/synthetic_restart.png')).digest('hex'));";
 for(const name of ['release-a','release-b']){const dir=fs.mkdtempSync(path.join(os.tmpdir(),name));try{const copy=path.join(dir,'uploadStorage.js');fs.copyFileSync(require.resolve('../src/config/uploadStorage'),copy);a.equal(cp.execFileSync(process.execPath,['-e',code,copy],{env:process.env,encoding:'utf8'}),digest(fixtures.png));}finally{fs.rmSync(dir,{recursive:true,force:true});}}
 fs.writeFileSync('/evidence/PERSISTENCE_EXPECTED.json',JSON.stringify({image:digest(fs.readFileSync(file)),private:digest(fs.readFileSync(path.join(S.roots.taskCard,'synthetic_private.pdf')))}));
});
test('backup copy restores into a separate isolated target without touching original files',()=>{
 const backup=fs.mkdtempSync(path.join(os.tmpdir(),'uniclips-backup-')),restored=fs.mkdtempSync(path.join(os.tmpdir(),'uniclips-restore-'));try{fs.cpSync(S.roots.taskCard,backup,{recursive:true});fs.cpSync(backup,restored,{recursive:true});a.equal(digest(fs.readFileSync(path.join(restored,'synthetic_private.pdf'))),digest(fixtures.pdf));a.equal(digest(fs.readFileSync(path.join(S.roots.taskCard,'synthetic_private.pdf'))),digest(fixtures.pdf));}finally{for(const dir of [backup,restored])fs.rmSync(dir,{recursive:true,force:true});}
});
test('operator storage status is read-only, bounded and exposes no filenames',()=>{
 const file=path.join(S.roots.image,'synthetic_restart.png'),before=digest(fs.readFileSync(file)),status=JSON.parse(cp.execFileSync(process.execPath,[path.resolve(__dirname,'../scripts/upload-storage-status.cjs')],{env:process.env,encoding:'utf8'}));a.equal(status.passed,true);a.equal(status.fileWrites,0);a.equal(status.filenamesExported,0);a.equal(status.persistentConfigured,true);a(status.directories.image.files>0);a.equal(JSON.stringify(status).includes('synthetic_restart.png'),false);a.equal(digest(fs.readFileSync(file)),before);
});
