import {readFileSync,statSync,writeFileSync} from 'node:fs';
import {parse,stringify} from 'yaml';
import {loadData} from '../src/data.ts';
import {receiptIds,receiptTemplate,previewReceipts} from '../src/receiptIntake.ts';

const [mode,...args]=process.argv.slice(2);
function run(){
  if(mode==='--template'&&args.length>1){
    const [path,...ids]=args;
    const list=ids.length===1&&ids[0]==='all'?receiptIds:[...new Set(ids)];
    const items=list.flatMap(receiptTemplate);
    writeFileSync(path,stringify({items}),{encoding:'utf8',flag:'wx',mode:0o600});
    console.log('已新建空模板，覆盖 '+list.length+' 条目标、'+items.length+' 条材料。未登记数据。');
  }else if(mode==='--check'&&args.length===1){
    const info=statSync(args[0]);
    if(!info.isFile()||info.size>2*1024*1024)throw Error();
    const file=parse(readFileSync(args[0],'utf8').replace(/^\uFEFF/,''),{maxAliasCount:0});
    const results=previewReceipts(file?.items,loadData());
    for(const r of results)console.log(r.id,r.matched?'字段匹配':'待核对',r.message);
    console.log('仅校验材料，未写入测试库、未执行用例。');
    if(results.some(r=>!r.matched))process.exitCode=1;
  }else{
    console.error('使用 --template data/receipts.yaml CASE-159 CASE-224 或 --template data/receipts.yaml all 新建空模板，使用 --check data/receipts.yaml 只读核对。');
    process.exitCode=2;
  }
}
try{run();}catch{
  // YAML 异常可能包含原文，不向终端回显。
  console.error('处理未完成。请检查文件路径、编码、编号、记录唯一性及浙商银行 SIT 凭证格式。新建模板不能覆盖已有文件。');
  process.exitCode=2;
}
