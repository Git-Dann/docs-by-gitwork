"use client";

import { useEffect, useRef, useState } from "react";
import { viewAsHeaders } from "@/lib/api";
import { Button } from "@/components/ui/button";

type Passage = {title:string;date:string;text:string};
type Reply = {id?:string;pending?:boolean;passages?:Passage[]};

async function send(body: Record<string,string>, signal:AbortSignal):Promise<Reply>{
  const r=await fetch("/api/dispatch/local",{
    method:"POST",cache:"no-store",redirect:"error",credentials:"same-origin",signal,
    headers:{"Content-Type":"application/json",...viewAsHeaders()},body:JSON.stringify(body)
  });
  if(!r.ok)throw Error();
  return r.json();
}

export function LocalPilot({client}:{client:string}){
  const [question,setQuestion]=useState("");
  const [status,setStatus]=useState("");
  const [working,setWorking]=useState(false);
  const [passages,setPassages]=useState<Passage[]>([]);
  const active=useRef<AbortController|null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function ask(){
    if(working||question.trim().length<3)return;
    const ctl=new AbortController();
    active.current=ctl;
    const timer=window.setTimeout(()=>ctl.abort(),110000);
    setWorking(true);setStatus("Checking your selected Pages on the M2…");setPassages([]);
    try{
      let r=await send({action:"ask",question,client},ctl.signal);
      const id=r.id;
      if(id){
        do{
          await new Promise(resolve=>window.setTimeout(resolve,2200));
          r=await send({action:"result",id,question,client},ctl.signal);
        }while(r.pending);
      }
      if(!Array.isArray(r.passages))throw Error();
      setPassages(r.passages);
      setStatus(r.passages.length?"Quoted from the selected Pages":"No supporting passage found in the selected Pages.");
    }catch{setStatus("No answer. Check access and the M2, then try again. No cloud model was used.")}
    finally{window.clearTimeout(timer);active.current=null;setWorking(false)}
  }
  return <details className="mx-4 my-3 rounded-lg border border-[var(--border-2)] p-3 text-sm">
    <summary className="cursor-pointer font-medium">Ask my M2 · read-only pilot</summary>
    <p className="py-2 text-xs">Selected Pages only. The M2 chooses evidence. Your question stays out of regular Dispatch chat.</p>
    <form onSubmit={e=>{e.preventDefault();e.stopPropagation();void ask()}}>
      <input className="app-input my-2 w-full" aria-label="Question for your M2"
        value={question} autoComplete="off" minLength={3} maxLength={400} required disabled={working}
        placeholder="Ask about the selected Pages" onChange={e=>{setQuestion(e.target.value);setPassages([]);setStatus("")}}/>
      <Button type="submit" variant="tertiary" size="sm" loading={working}>Check on M2</Button>
    </form>
    <div role="status" className="text-xs">{status}</div>
    {passages.map((p,i)=><figure key={i} className="mt-3 border-l-2 pl-3">
      <blockquote>{p.text}</blockquote><figcaption className="mt-1 text-xs">{p.title} · {p.date}</figcaption>
    </figure>)}
  </details>;
}
