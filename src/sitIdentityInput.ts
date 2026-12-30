import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {idCardValid} from './data.ts';
import {deviceScreenshot} from './device.ts';
import {sleep} from './executor.ts';
import {guard,type SitDevice} from './sitDevice.ts';
import type {Session} from './sitRun.ts';

// 只在经同号短信进入的实名表单录入。当前拼音键盘只校准过本机的一个专用实名样本。
function candidate(u:SitDevice,letter:string,expanded:boolean){
  const shot=deviceScreenshot(u.serial);
  guard(shot.ok&&shot.png&&u.ctx.activity(true)===u.focus,'候选栏不可读，未选择姓名');
  const area=expanded?[205,1422,875,2210]:[0,1396,937,1545];
  const script=fileURLToPath(new URL('../scripts/read-sit-candidate.ps1',import.meta.url));
  const output=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,
    ...[letter.charCodeAt(0),1080,2376,...area].map(String)],{input:shot.png,encoding:'utf8',timeout:12000,windowsHide:true});
  shot.png.fill(0);
  guard(output.status===0,'本机中文候选栏无法核对');
  const match=/^(\d+),(\d+)$/.exec(output.stdout.trim());
  if(!match)return;
  const x=Number(match[1]),y=Number(match[2]);
  guard(x>area[0]&&x<area[2]&&y>area[1]&&y<area[3],'候选字不在键盘范围');
  return [x,y] as const;
}
export function identityFields(u:SitDevice,business:string){
  const fields=u.nodes.filter(n=>n.attrs.class==='android.widget.EditText').sort((a,b)=>a.bounds[1]-b.bounds[1]);
  guard(u.focus.endsWith('H5Activity')&&u.has(business,'输入本人身份证信息','姓名','身份证号码','继续','返回')&&
    fields.length===2&&fields.every(n=>n.attrs.enabled==='true'&&n.attrs.password!=='true')&&
    fields[0].bounds[3]<fields[1].bounds[1]&&!u.has('同意并继续'),'实名核身表单或业务不符');
  return fields;
}
export function faceRequired(u:SitDevice){
  return u.has('~人脸识别')||u.has('~人脸信息处理')||u.has('~刷脸');
}
export async function identityForm(s:Session,business:string){
  const {ui:u,target:a}=s,f=a.fields;
  guard((s.id==='CASE-003'&&business==='验证实名信息'||s.id==='CASE-068'&&business==='钱包解挂'||
    s.id==='CASE-074'&&['验证实名信息','修改支付密码'].includes(business))&&a.id==='sit-yujianping'&&a.verified&&!a.skip&&
    f.walletId.endsWith('6848')&&f.bank==='浙商银行'&&f.walletLevel==='二类'&&idCardValid(f.idCard)&&
    /^[\u4e00-\u9fff]{3}$/.test(f.name)&&u.view.width===1080&&u.view.height===2376,'没有匹配的本机专用实名样本');
  const fields=()=>identityFields(u,business);
  guard(fields().every(n=>!n.label),'实名信息未清空，未录入');
  s.captureCheckpoint('同号验证通过后的实名信息空表单');
  u.touch(fields()[0]);await u.refresh(1150);
  const keyboard=()=>u.shell('settings','get','secure','default_input_method')==='com.baidu.input_vivo/.ImeVivoService'&&
    u.shell('dumpsys','window','displays').includes('type=ime frame=[0,1395][1080,2376]');
  const alias=a.id.slice(4),syllables=[alias.slice(0,2),alias.slice(2,6),alias.slice(6)];
  for(const [i,syllable] of syllables.entries()){
    guard(fields()[0].attrs.focused==='true'&&fields()[0].label===f.name.slice(0,i)&&keyboard(),'拼音键盘或姓名回读不符，未继续');
    for(const letter of syllable){
      const rows=['qwertyuiop','asdfghjkl','zxcvbnm'];
      const row=rows.findIndex(v=>v.includes(letter));
      guard(row>=0,'缺少本机拼音映射');
      u.tapPoint([[68,120,222][row]+105*rows[row].indexOf(letter),[1630,1810,1970][row]]);
      await sleep(150);
    }
    await sleep(450);
    let hit=candidate(u,f.name[i],false);
    if(!hit&&keyboard()){
      u.tapPoint([1002,1466]);await sleep(700);
      hit=candidate(u,f.name[i],true);
    }
    guard(hit&&keyboard(),'未匹配唯一姓名候选，不猜测或提交');
    u.tapPoint(hit);await u.refresh(600);
  }
  guard(fields()[0].label===f.name&&!fields()[1].label,'姓名与本次测试资料不符');
  u.touch(fields()[1]);await u.refresh(800);
  guard(fields()[1].attrs.focused==='true'&&!fields()[1].label,'证件框未就绪');
  for(const digit of f.idCard)u.input('text',digit);
  await u.refresh(750);
  if(u.shell('dumpsys','input_method').includes('mInputShown=true'))await u.back('输入本人身份证信息');
  guard(fields()[0].label===f.name&&fields()[1].label.replace(/\s/g,'')===f.idCard&&
    u.one('继续').attrs.enabled==='true','本人实名资料回读不一致，未提交');
  await u.tap('继续','输入本人身份证信息',1800);
  await u.until(()=>faceRequired(u)||!u.has('输入本人身份证信息'),'实名核身未返回明确结果，不重复提交');
  guard(!faceRequired(u),'实名信息已提交，需本人完成人脸识别，未代为同意或继续');
}
