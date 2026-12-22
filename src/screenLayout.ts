// 仅按比例计算普通滚动。键盘、支付、拖动排序和滑块仍使用各自的校准信息。
export type Viewport = Readonly<{ width:number; height:number }>;
export type SwipeDirection = 'up'|'down'|'left'|'right';
type Box = readonly number[];

export function viewport(screen:string):Viewport|undefined {
  const m=/^([1-9]\d{1,4})x([1-9]\d{1,4})$/.exec(screen);
  if(m)return {width:Number(m[1]),height:Number(m[2])};
}

export function inside(view:Viewport,x:number,y:number){
  return Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=0&&y>=0&&x<view.width&&y<view.height;
}

export function visibleBox(view:Viewport,box:Box){
  const [l,t,r,b]=box;
  return box.length===4&&box.every(Number.isSafeInteger)&&l>=0&&t>=0&&l<r&&t<b&&r<=view.width&&b<=view.height;
}

export function controlCenter(view:Viewport,box:Box){
  if(!visibleBox(view,box))return;
  const [l,t,r,b]=box;
  return {x:Math.floor((l+r)/2),y:Math.floor((t+b)/2)};
}

// 单个主要滚动区如果被工具栏、底栏或弹层缩短，将手势限制在容器内部。
// 多个候选时不猜测容器。没有明确的容器时保留原路径的比例。
export function scrollGesture(view:Viewport,direction:SwipeDirection,containers:Box[]=[],style:'navigation'|'sit'='navigation'){
  const {width:w,height:h}=view;
  const vertical=direction==='up'||direction==='down';
  const x=Math.round(w*(style==='sit'?13/27:0.5));
  const top=Math.round(h*(style==='sit'?355/1188:0.29));
  const bottom=Math.round(h*(style==='sit'?865/1188:0.76));
  const boxes=containers.filter(box=>{
    const [l,t,r,b]=box;
    return visibleBox(view,box)&&r-l>=w*0.6&&b-t>=h*0.35&&l<=x&&x<r;
  });
  let first=top,last=bottom;
  if(vertical&&boxes.length===1){
    const [,t,,b]=boxes[0],pad=Math.ceil((b-t)*0.12);
    first=Math.max(first,t+pad);
    last=Math.min(last,b-pad);
    if(last-first<(b-t)*0.32){first=t+pad;last=b-pad;}
  }
  const forward=direction==='up'||direction==='left';
  const a=vertical?[x,last]:[Math.round(w*0.8),Math.round(h*0.5)];
  const b=vertical?[x,first]:[Math.round(w*0.2),Math.round(h*0.5)];
  return forward?[...a,...b]:[...b,...a];
}
