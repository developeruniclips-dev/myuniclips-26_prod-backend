'use strict';
const {mailbox,transportOptions}=require('../../utils/emailService');
function createMailer({env=process.env,mailer=require('nodemailer')}={}){
 return async item=>{
  if(!['registered','security_hold','bank_change_requested','bank_change_authorized','bank_change_completed'].includes(item.kind)||!/^[a-f0-9-]{36}$/.test(item.id))throw Error('Invalid bank notification');
  const frontend=new URL(env.FRONTEND_URL||'https://myuniclips.com');
  if(frontend.protocol!=='https:'||frontend.username||frontend.password||frontend.pathname!=='/'||frontend.search||frontend.hash)throw Error('Bank notification configuration unavailable');
  const replacementText={"bank_change_requested":"A support-led payout bank replacement was requested. New payouts are held. No replacement details have been accepted. If you did not request this, report it immediately through UniClips support to block the change.","bank_change_authorized":"Security review and the waiting period are complete. A SuperAdmin authorized you to proceed through the existing support case with fresh authentication, resolution and confirmation. Your account has not been silently replaced. Report an unauthorized request immediately.","bank_change_completed":"You confirmed a replacement payout destination through your support case. Historical destinations and already authorized payouts retain their original details. A security hold remains until privileged review. Report an unauthorized change immediately."};
  const to=await mailbox(item.email),from=await mailbox(env.EMAIL_USER);let transport;
  try{
   transport=mailer.createTransport({...transportOptions(env),requireTLS:true});
   await transport.sendMail({from:{name:'UniClips',address:from},to:{address:to},envelope:{from,to:[to]},
    subject:item.kind.startsWith('bank_change_')?'UniClips payout bank replacement security update':item.kind==='security_hold'?'UniClips payout security hold':'UniClips payout bank account registered',
    text:replacementText[item.kind]?(replacementText[item.kind]+'\n\n'+frontend.origin+'/support'):(item.kind==='security_hold'?'A bank-security concern has been reported. New Nigerian payout submissions are blocked pending privileged support review. No bank account has been replaced. Already submitted transfers must be traced independently; a hold cannot recall them. Contact UniClips support immediately.':'Your UniClips payout bank account has been registered.\n\nEarnings remain held. Registration does not initiate a payout, establish full KYC or prove legal account ownership.\n\nIf you did not register this account, contact UniClips support immediately.')+'\n\n'+frontend.origin+'/support',
    messageId:'<bank-'+item.id+'@myuniclips.com>',disableFileAccess:true,disableUrlAccess:true});
  }finally{try{transport?.close?.();}catch{}}
 };
}
module.exports={createMailer};
