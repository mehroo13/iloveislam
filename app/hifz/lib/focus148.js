// Measure the page itself. Inter-page dividers, centred margins and footers do not scale.
export function pageFocus148(main,x,y,dx=0,dy=0) {
 const view=main.getBoundingClientRect();
 const frames=main.querySelectorAll('[data-frame-page]');
 let frame=null,best=Infinity;
 for(const el of frames){
  const r=el.getBoundingClientRect();
  if(!r.height||!r.width)continue;
  const gap=Math.max(0,r.top-view.top-y,view.top+y-r.bottom);
  if(gap<best){frame=el;best=gap}
 }
 if(!frame)return null;
 const r=frame.getBoundingClientRect(),u=(view.left+x-r.left)/r.width,v=(view.top+y-r.top)/r.height;
 return ()=>{
  if(!frame.isConnected||!main.contains(frame))return false;
  const next=frame.getBoundingClientRect(), box=main.getBoundingClientRect();
  if(!next.width||!next.height)return false;
  main.scrollLeft+=next.left+u*next.width-box.left-x-dx;
  main.scrollTop+=next.top+v*next.height-box.top-y-dy;
  return true;
 }
}
