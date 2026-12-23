import {useEffect,useRef,useState} from "react";
import type {MarketFace} from "../tauri";

// Keep visited rows mounted for immediate reverse scrolling. The ranking and
// search still run over the full local catalogue, not just the mounted rows.
export function useMarketWindow(items:MarketFace[],active:boolean,columns:number) {
  const [limit,setLimit]=useState(72);
  const history=useRef({top:0,time:0});
  const count=Math.min(limit,items.length);
  useEffect(()=>{
    if(!active)return;
    const root=document.querySelector<HTMLElement>('[data-pf-market]');
    if(!root)return;
    let raf=0;
    function measure(){
      raf=0;
      if(!root||!root.clientHeight)return;
      const now=performance.now(), prev=history.current;
      const speed=(root.scrollTop-prev.top)/Math.max(16,now-prev.time);
      history.current={top:root.scrollTop,time:now};
      const lead=Math.min(8,3+Math.ceil(Math.abs(speed)/2));
      const ahead=Math.max(0,root.scrollHeight-root.clientHeight-root.scrollTop);
      if(count<items.length&&ahead<lead*root.clientHeight)
        setLimit(n=>n+Math.max(48,columns*lead*4));
    }
    // Observe only undecoded covers, without measuring every card on every frame.
    const observer = new IntersectionObserver(entries=>{
      for (const entry of entries) {
        if(!entry.isIntersecting) continue;
        const img=entry.target as HTMLImageElement;
        observer.unobserve(img);
        img.loading="eager";
        if(img.decode) void img.decode().catch(()=>{});
      }
    },{root,rootMargin:`${root.clientHeight*3}px 0px ${root.clientHeight*6}px`});
    const observe=()=>root.querySelectorAll('img[loading="lazy"]').forEach(img=>observer.observe(img));
    observe();
    const added=new MutationObserver(records=>{
      for(const record of records) for(const node of record.addedNodes){
        if(!(node instanceof Element))continue;
        if(node.matches('img[loading="lazy"]'))observer.observe(node);
        node.querySelectorAll('img[loading="lazy"]').forEach(img=>observer.observe(img));
      }
    });
    added.observe(root,{childList:true,subtree:true});
    const schedule=()=>{if(!raf)raf=requestAnimationFrame(measure)};
    root.addEventListener("scroll",schedule,{passive:true});
    schedule();
    return ()=>{added.disconnect();observer.disconnect();cancelAnimationFrame(raf);root.removeEventListener("scroll",schedule)};
  },[items,active,columns,count]);
  return count;
}
