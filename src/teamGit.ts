import {execFile} from 'node:child_process';
import {existsSync,mkdirSync} from 'node:fs';
import {hostname} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {reportsDir} from './record.ts';
import {DeskError,requireDesk,digest} from './aiPlan.ts';

const ref='refs/heads/mtest-team';
const remote=()=>process.env.MTEST_TEAM_REMOTE?.trim()||'';
export const shared=()=>!!remote();
export function identity(){
  const name=process.env.MTEST_MEMBER||'本机-'+digest([hostname(),resolve(reportsDir())]).slice(0,8);
  const role=process.env.MTEST_TEAM_ROLE||(shared()?'tester':'admin');
  requireDesk(/^[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9_-]{0,23}$/.test(name)&&!/\d{9}/.test(name),'请设置成员别名，不使用手机号或邮箱');
  requireDesk(['tester','reviewer','admin','viewer'].includes(role),'协作角色无效');
  return {name,role,shared:shared(),write:role!=='viewer',review:['admin','reviewer'].includes(role)};
}
const repository=()=>resolve(reportsDir(),'workspaces',shared()?digest(remote()).slice(0,24)+'.git':'local.git');

// 专用 bare 仓库，无 checkout、无工作区变更，无强推。仅允许部署环境指定远端。
async function git(args:string[],input?:string){
  const who=identity().name;
  const env:NodeJS.ProcessEnv={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',
    GIT_AUTHOR_NAME:who,GIT_COMMITTER_NAME:who,GIT_AUTHOR_EMAIL:'team@localhost',GIT_COMMITTER_EMAIL:'team@localhost'};
  for(const k of ['GIT_DIR','GIT_INDEX_FILE','GIT_WORK_TREE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])delete env[k];
  const dir=repository();
  return new Promise<string>((ok,fail)=>{
    const child=execFile('git',['--git-dir='+dir,'-c','core.hooksPath='+join(dir,'no-hooks'),'-c','protocol.ext.allow=never',...args],
      {env,windowsHide:true,timeout:25000,maxBuffer:16*1024*1024,encoding:'utf8'},(err,out)=>{
        if(err)fail(new DeskError('协作 Git 操作失败（'+args[0]+'）。请检查私库地址、网络和访问权限，再同步确认。'));
        else ok(out.trim());
      });
    child.stdin?.on('error',()=>{});
    child.stdin?.end(input);
  });
}
type Snapshot<T>={state:T;head:string;offline:boolean};
async function read<T>(init:()=>T,offlineOk:boolean):Promise<Snapshot<T>>{
  const dir=repository();
  if(!existsSync(join(dir,'HEAD'))){
    mkdirSync(dir,{recursive:true});
    await git(['init','--bare',dir]);
  }
  const local=await git(['for-each-ref','--format=%(objectname)',ref]);
  let head=local,offline=false;
  const url=remote();
  if(url){
    requireDesk((isAbsolute(url)||/^(https:\/\/[^@/\s]+\/|ssh:\/\/(?:[\w.-]+@)?[\w.-]+(?::\d+)?\/|git@[\w.-]+:)/.test(url))&&!/[\r\n]/.test(url),'请使用独立私有 Git 地址或绝对路径，禁止嵌入密码');
    try{
      const line=await git(['ls-remote','--refs',url,ref]);
      head=line.split(/\s/)[0];
      requireDesk(!head&&!local||/^[\da-f]{40,64}$/.test(head),'远端分支缺失，请管理员核实仓库');
      if(head!==local){
        await git(['fetch','--no-tags','--no-write-fetch-head',url,ref]);
        if(local)await git(['merge-base','--is-ancestor',local,head]);
      }
    }catch(e){
      if(!offlineOk)throw e;
      head=local;offline=true;
    }
  }
  const state=head?JSON.parse(await git(['show',head+':team.json'])) as T:init();
  if(head!==local)await git(['update-ref',ref,head,local]);
  return {state,head,offline};
}
let queue=Promise.resolve();
function serial<T>(fn:()=>Promise<T>){
  const result=queue.then(fn,fn);
  queue=result.then(()=>{},()=>{});
  return result;
}
export function pull<T>(init:()=>T){return serial(()=>read(init,true));}

export function transact<T,R>(init:()=>T,operation:string,change:(state:T)=>R){
  return serial(async()=>{
    requireDesk(identity().write,'当前角色只允许查看');
    for(let i=0;;i++){
      const {state,head}=await read(init,false);
      const before=digest(state);
      const value=change(state);
      if(before===digest(state))return value;
      const json=JSON.stringify(state);
      requireDesk(Buffer.byteLength(json)<14*1024*1024,'协作仓库达到单快照上限，请管理员归档后重试');
      const blob=await git(['hash-object','-w','--stdin'],json);
      const tree=await git(['mktree'],'100644 blob '+blob+'\tteam.json\n');
      const next=await git(['commit-tree',tree,...(head?['-p',head]:[]),'-m','mtest: '+operation]);
      try{
        if(shared())await git(['push','--porcelain',remote(),next+':'+ref]);
        else await git(['update-ref',ref,next,head]);
      }catch(e){
        // 非快进仅重试纯数据变换，不重试设备动作。
        if(i>=2)throw e;
        continue;
      }
      if(shared())await git(['update-ref',ref,next,head]).catch(()=>{});
      return value;
    }
  });
}
