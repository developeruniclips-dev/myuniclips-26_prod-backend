'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const appRoot=path.resolve(__dirname,'../..');
function configuration(env=process.env){
 const render=env.RENDER==='true',raw=env.UPLOAD_STORAGE_ROOT;
 if(render&&raw!=='/var/data/uniclips')throw Error('UPLOAD_PERSISTENT_ROOT_REQUIRED');
 if(raw&&(!path.isAbsolute(raw)||path.resolve(raw)!==raw||raw===path.parse(raw).root))throw Error('UPLOAD_STORAGE_ROOT_INVALID');
 const persistent=raw?path.resolve(raw):null;
 if(persistent&&(persistent===appRoot||persistent.startsWith(appRoot+path.sep)))throw Error('UPLOAD_STORAGE_ROOT_IN_SOURCE');
 const staging=env.UPLOAD_STAGING_ROOT||(persistent?path.join(os.tmpdir(),'uniclips-video-staging'):path.join(appRoot,'private-uploads/videos'));
 if(!path.isAbsolute(staging)||path.resolve(staging)!==staging)throw Error('UPLOAD_STAGING_ROOT_INVALID');
 if(persistent&&(staging===persistent||staging.startsWith(persistent+path.sep)||persistent.startsWith(staging+path.sep)))throw Error('UPLOAD_STAGING_MUST_BE_SEPARATE');
 if(render&&staging!=='/tmp/uniclips-video-staging')throw Error('UPLOAD_STAGING_ROOT_INVALID');
 return Object.freeze({persistent,render,roots:Object.freeze({image:persistent?path.join(persistent,'public/profile-images'):path.join(appRoot,'uploads/profile-images'),taskCard:persistent?path.join(persistent,'private/task-cards'):path.join(appRoot,'private-uploads/task-cards'),legacyTaskCard:persistent?path.join(persistent,'private/task-cards'):path.join(appRoot,'uploads/task-cards'),video:staging})});
}
const selected=configuration();
function safeDirectory(dir,{create=false}={}){
 if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const s=fs.lstatSync(dir);
 if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(dir)!==path.resolve(dir))throw Error('UPLOAD_DIRECTORY_UNSAFE');
 if(process.platform!=='win32'&&((s.mode&0o077)!==0||(process.getuid&&s.uid!==process.getuid())))throw Error('UPLOAD_DIRECTORY_PERMISSIONS');
 fs.accessSync(dir,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);
}
function initializeUploadStorage(config=selected){
 if(!config.persistent)return {persistent:false}; // Existing local development/test layout.
 // The mount must already exist. Never create an ephemeral lookalike on Render.
 if(config.render){const mounts=fs.readFileSync('/proc/self/mountinfo','utf8').trim().split('\n').map(l=>l.split(' - ')[0].split(' ')[4].replace(/\\040/g,' '));if(!mounts.includes(config.persistent))throw Error('UPLOAD_PERSISTENT_MOUNT_MISSING');}
 const mount=fs.lstatSync(config.persistent);if(!mount.isDirectory()||mount.isSymbolicLink()||fs.realpathSync(config.persistent)!==config.persistent)throw Error('UPLOAD_DIRECTORY_UNSAFE');
 // Render owns the mount root; private/public child trees must be service-owned 0700.
 for(const dir of [path.join(config.persistent,'public'),path.join(config.persistent,'private'),config.roots.image,config.roots.taskCard,config.roots.video])safeDirectory(dir,{create:true});
 return {persistent:true,stagingPersistent:false};
}
async function sealUpload(file,category){
 await fs.promises.chmod(file,0o600);
 if(selected.persistent&&category!=='video'){const handle=await fs.promises.open(file,'r+');try{await handle.sync();}finally{await handle.close();}}
}
module.exports={configuration,selected,roots:selected.roots,initializeUploadStorage,sealUpload,safeDirectory};
