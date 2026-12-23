import {useEffect,useRef} from "react";
import {invoke} from "../tauri";

// Independent of accounts, diagnostics and hardware identifiers.
export function useGrowth(enabled:boolean, step:string, tab:string, phase:string, code:string|null) {
  const current = useRef({step,tab,phase,code});
  current.current={step,tab,phase,code};
  const lastPhase=useRef(phase);
  const emit=useRef<()=>void>(()=>{});
  useEffect(()=>{
    lastPhase.current=current.current.phase;
    if(!enabled||!invoke) return;
    const send=invoke;
    let timer:number|undefined;
    const update=(flush=false)=>{
      if(document.hidden) return;
      try {
        let id=localStorage.getItem("pf.stats.id");
        if(!id){
          id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
          localStorage.setItem("pf.stats.id",id);
        }
        const day=Math.floor((Date.now()+28800000)/86400000);
        const prev=JSON.parse(localStorage.getItem("pf.stats.today")||"null");
        const state=prev?.day===day?prev:{day,ok:0,failed:0,features:0};
        const {step,tab,phase,code}=current.current;
        const mask=step==="video_watchface"?8:step==="depth_watchface"?16:step==="dial_edit"?2:
          step==="main"?(tab==="market"?1:tab==="manage"?4:0):0;
        const changed=(state.features&mask)!==mask||lastPhase.current!==phase;
        state.features|=mask;
        if(lastPhase.current!==phase){
          if(phase==="done") state.ok++;
          if(phase==="error") state.failed++;
          lastPhase.current=phase;
        }
        localStorage.setItem("pf.stats.today",JSON.stringify(state));
        if(!flush&&!changed)return;
        clearTimeout(timer);
        timer=window.setTimeout(()=>{
          try {
            if(!document.hidden && localStorage.getItem("pf.stats.optin")==="1" && localStorage.getItem("pf.stats.id")===id)
              void send("growth_pulse",{payload:{...state,id,model:/^[\w.-]{1,60}$/.test(code||"")?code:""}}).catch(()=>{});
          } catch { /* Skip delivery if we cannot confirm consent. */ }
        },flush?300:1200);
      } catch { /* A storage failure must never block installation. */ }
    };
    emit.current=()=>update();
    const visible=()=>update(true);
    visible();
    const interval=setInterval(visible,240000);
    document.addEventListener("visibilitychange",visible);
    return ()=>{clearInterval(interval);clearTimeout(timer);document.removeEventListener("visibilitychange",visible);emit.current=()=>{}};
  },[enabled]);
  useEffect(()=>{emit.current()},[step,tab,phase,code]);
}
