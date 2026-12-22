import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/encryption";
import { requireAuthedUser } from "@/server/auth/effective-user";
import { briefEnabled, clientBrief, canAskPilot, denied, digest, evidence, factsEnabled, json, pilotConfig, scopeFor, tidy } from "@/server/dispatch/local-pilot";

export const dynamic = "force-dynamic";
const schema=z.discriminatedUnion("action",[
  z.object({action:z.literal("brief"),client:z.string().min(1).max(120)}).strict(),
  z.object({action:z.literal("access"),client:z.string().min(1).max(120)}).strict(),
  z.object({action:z.literal("ask"),client:z.string().min(1).max(120),question:z.string().trim().min(3).max(400)}).strict(),
  z.object({action:z.literal("result"),client:z.string().min(1).max(120),question:z.string().trim().min(3).max(400),id:z.string().uuid()}).strict()
]);

export async function POST(req: Request) {
  try {
    if(req.headers.get("content-type")!=="application/json"||Number(req.headers.get("content-length"))>4096) return denied();
    const cfg = pilotConfig();
    if (!cfg) return denied();
    const user = await requireAuthedUser(req);
    if (!canAskPilot(req, user, cfg)) return denied();
    const b = schema.parse(await req.json());
    const ctx = await scopeFor(user, cfg, b.client);
    if (b.action === "access") return json({facts: await factsEnabled(ctx), brief: briefEnabled()});
    if (b.action === "brief") return json(await clientBrief(ctx));
    const {workspaceId,userId,clientId,worker}=ctx.cfg;
    const owner={workspaceId,userId,clientId,worker};
    const question=tidy(b.question);
    if(question.length<3||question.length>400) return denied();
    const slots=prisma.dispatchPilotSlot;
    await slots.deleteMany({where:{workspaceId,expiresAt:{lte:new Date()}}});
    if(b.action==="ask"){
      const hits=await evidence(ctx,question);
      if(!hits.length) return json({passages:[]});
      const id=randomUUID();
      const sealed=encrypt(question);
      try{
        await slots.create({data:{...owner,id,sealed,stamp:digest(JSON.stringify([id,question,hits])),
          expiresAt:new Date(Date.now()+105000)}});
      }catch{return json({error:"Another request is pending or the pilot is unavailable."},409)}
      return json({id});
    }
    const where={...owner,id:b.id,expiresAt:{gt:new Date()}};
    const job=await slots.findFirst({where});
    if(!job) return denied();
    if (job.phase === "waiting" && job.expiresAt.getTime() <= Date.now() + 70000) {
      await slots.deleteMany({where:{...where, phase:"waiting"}});
      return json({error:"Worker unavailable."},503);
    }
    if(job.phase==="waiting"||job.phase==="claimed")return json({pending:true});
    const removed=await slots.deleteMany({where:{...where,phase:job.phase}});
    if(removed.count!==1||job.phase!=="complete")return json({error:"The M2 could not answer."},503);
    const hits=await evidence(ctx,question);
    if(job.stamp!==digest(JSON.stringify([b.id,question,hits]))||job.expiresAt.getTime()<=Date.now())return denied();
    const ids=job.selected;
    if(ids.length>3 || new Set(ids).size!==ids.length || ids.some(n=>!Number.isInteger(n)||n<1||n>hits.length))return denied();
    return json({passages:ids.map(n=>{
      const {title,date,text,href}=hits[n-1];
      return {title,date,text,href};
    })});
  }catch{return denied()}
}
