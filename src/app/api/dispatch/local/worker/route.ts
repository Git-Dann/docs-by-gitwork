import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/encryption";
import { denied, digest, json, pilotConfig, recheckForWorker, evidence } from "@/server/dispatch/local-pilot";

export const dynamic="force-dynamic";
const action=z.discriminatedUnion("action",[
  z.object({action:z.literal("claim")}).strict(),
  z.object({action:z.literal("complete"),id:z.string().uuid(),selected:z.array(z.number().int().min(1).max(6)).max(3)}).strict(),
  z.object({action:z.literal("fail"),id:z.string().uuid()}).strict()
]);

export async function POST(req:Request){
  try{
    const cfg=pilotConfig(), key=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get("authorization")??"")?.[1];
    if(!cfg||!key||req.headers.has("origin")||req.headers.has("cookie")||req.headers.get("content-type")!=="application/json"||
      Number(req.headers.get("content-length"))>512||
      !timingSafeEqual(Buffer.from(digest(key)),Buffer.from(cfg.worker)))return denied();
    const b=action.parse(await req.json());
    const {workspaceId,userId,clientId,worker}=cfg;
    const owner={workspaceId,userId,clientId,worker};
    const slots=prisma.dispatchPilotSlot;
    if(b.action==="claim"){
      const job=await slots.findFirst({where:{...owner,phase:"waiting",expiresAt:{gt:new Date(Date.now()+70000)}}});
      if(!job||!job.sealed)return json({job:null});
      const got=await slots.updateMany({where:{...owner,id:job.id,phase:"waiting",expiresAt:{gt:new Date()}},
        data:{phase:"claimed",sealed:null}});
      if(got.count!==1)return json({job:null});
      try{
        const question=decrypt(job.sealed);
        const ctx=await recheckForWorker(cfg);
        const hits=await evidence(ctx,question);
        if(!hits.length||job.stamp!==digest(JSON.stringify([job.id,question,hits]))||
           job.expiresAt.getTime()<=Date.now()+65000)throw Error();
        const packet={version:1,scope:"work",question,passages:hits.map(({type,date,text})=>({type,date,text}))};
        return json({job:{id:job.id,packet}});
      }catch{
        await slots.deleteMany({where:{...owner,id:job.id}});
        return denied();
      }
    }
    const saved=await slots.updateMany({where:{...owner,id:b.id,phase:"claimed",expiresAt:{gt:new Date()}},
      data:{phase:b.action==="complete"?"complete":"failed",selected:b.action==="complete"?b.selected:[]}});
    return saved.count===1?json({ok:true}):denied();
  }catch{return denied()}
}
