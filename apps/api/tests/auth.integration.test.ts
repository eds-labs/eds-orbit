import{describe,it,expect,beforeAll,afterAll}from'vitest';import Redis from'ioredis';import{randomUUID,randomBytes}from'node:crypto';import{buildServer}from'../src/server.ts';import{makeAuth}from'../src/auth.ts';import{authDb,closeDatabase}from'../../../packages/db/src/index.ts';
const enabled=Boolean(process.env.TEST_DATABASE_URL);
describe.skipIf(!enabled)('Authentication and project API boundary',()=>{
 let app:Awaited<ReturnType<typeof buildServer>>,workspaceId:string,projectA:string,projectB:string,owner:string,viewer:string,ownerCookie:string,viewerCookie:string;const origin=process.env.APP_ORIGIN!;
 beforeAll(async()=>{app=await buildServer();const auth=makeAuth(),password=randomBytes(24).toString('base64url');const o=await auth.api.signUpEmail({body:{email:randomUUID()+'@example.invalid',name:'Synthetic API owner',password}}),v=await auth.api.signUpEmail({body:{email:randomUUID()+'@example.invalid',name:'Synthetic API viewer',password}});owner=o.user.id;viewer=v.user.id;const w=await authDb.workspace.create({data:{name:'Synthetic API isolation',members:{create:[{userId:owner,role:'owner'},{userId:viewer,role:'viewer'}]}}});workspaceId=w.id;projectA=(await authDb.project.create({data:{workspaceId,name:'Authorized',members:{create:{userId:viewer,role:'viewer'}}}})).id;projectB=(await authDb.project.create({data:{workspaceId,name:'Other'}})).id;
 async function signIn(email:string){const r=await app.inject({method:'POST',url:'/api/auth/sign-in/email',headers:{origin},payload:{email,password}});expect(r.statusCode).toBe(200);const cookies=r.headers['set-cookie'];return(Array.isArray(cookies)?cookies:[cookies]).map(c=>c!.split(';')[0]).join('; ')}ownerCookie=await signIn(o.user.email);viewerCookie=await signIn(v.user.email)});
 afterAll(async()=>{await authDb.workspace.delete({where:{id:workspaceId}});await authDb.user.deleteMany({where:{id:{in:[owner,viewer]}}});await app?.close();await closeDatabase()});
 it('reports public readiness states without details',async()=>{const r=await app.inject('/api/health/ready');expect([200,503]).toContain(r.statusCode);expect(Object.keys(r.json()).sort()).toEqual(['database','status','worker']);expect(r.json().database).toBe('ok');expect(r.json().status).toBe(r.json().worker==='ready'?'ok':'degraded')});
 it('reports the Postiz queue state publicly and fails only when a fresh check saw it stalled',async()=>{const redis=new Redis(process.env.REDIS_URL!),key='orbit:postiz-queue:'+process.env.PUBLISHER_INSTANCE_ID,field=randomUUID();try{const before=await app.inject('/api/health/postiz');expect(Object.keys(before.json())).toEqual(['status']);await redis.hset(key,field,JSON.stringify({status:'stalled',checkedAt:new Date().toISOString()}));const stalled=await app.inject('/api/health/postiz');expect(stalled.statusCode).toBe(503);expect(stalled.json()).toEqual({status:'stalled'});await redis.hset(key,field,JSON.stringify({status:'stalled',checkedAt:new Date(Date.now()-3600_000).toISOString()}));expect((await app.inject('/api/health/postiz')).json()).toEqual(before.json())}finally{await redis.hdel(key,field);redis.disconnect()}});
it('A02: requires authenticated session and rejects public registration',async()=>{expect((await app.inject('/api/me')).statusCode).toBe(401);expect((await app.inject({method:'POST',url:'/api/auth/sign-up/email',headers:{origin},payload:{}})).statusCode).toBe(403)});
 it('A03/A24: viewer reads assigned project only and cannot inspect another project',async()=>{expect((await app.inject({url:`/api/projects/${projectA}/content`,headers:{cookie:viewerCookie}})).statusCode).toBe(200);for(const collection of['content','connectors','jobs','evidence','documents'])expect((await app.inject({url:`/api/projects/${projectB}/${collection}`,headers:{cookie:viewerCookie}})).statusCode).toBe(404)});
 it('A03: viewer cannot mutate, upload, generate images or manage project membership',async()=>{for(const route of[`/api/projects/${projectA}/missions`,`/api/projects/${projectA}/assets/upload`,`/api/projects/${projectA}/images/generate`,`/api/projects/${projectA}/actions/pause`,`/api/projects/${projectA}/actions/add-member`])expect((await app.inject({method:'POST',url:route,headers:{origin,cookie:viewerCookie},payload:{}})).statusCode).toBe(403)});
 it('A03: viewer cannot read agent runs or AI cost, and other projects stay hidden',async()=>{for(const route of['agent-runs','ai-cost']){expect((await app.inject({url:`/api/projects/${projectA}/${route}`,headers:{cookie:viewerCookie}})).statusCode).toBe(403);expect((await app.inject({url:`/api/projects/${projectB}/${route}`,headers:{cookie:viewerCookie}})).statusCode).toBe(404);expect((await app.inject({url:`/api/projects/${projectA}/${route}`,headers:{cookie:ownerCookie}})).statusCode).toBe(200)}expect((await app.inject({url:`/api/projects/${projectA}/ai-cost?groupBy=bogus`,headers:{cookie:ownerCookie}})).statusCode).toBe(400)});
 it('A24: cross-origin writes are refused before parsing',async()=>{expect((await app.inject({method:'POST',url:`/api/projects/${projectA}/missions`,headers:{origin:'https://attacker.example.invalid',cookie:ownerCookie},payload:{}})).statusCode).toBe(403)});
 it('A02: owner can create project with valid member relation and no production defaults',async()=>{const r=await app.inject({method:'POST',url:'/api/projects',headers:{origin,cookie:ownerCookie},payload:{name:'Created by API',workspaceId,timezone:'Europe/Berlin',language:'en'}});expect(r.statusCode).toBe(201);expect(r.json().mode).toBe('observe');expect(r.json().paused).toBe(false)});
  it("archives, restores and deletes a project only for an owner with exact confirmation", async () => {
    const name = "Synthetic lifecycle project";
    const project = await authDb.project.create({
      data: { workspaceId, name, members: { create: { userId: viewer, role: "viewer" } } },
    });
    const url = `/api/projects/${project.id}/lifecycle`;
    const mutate = (payload: Record<string, unknown>, cookie = ownerCookie) =>
      app.inject({ method: "POST", url, headers: { origin, cookie }, payload });
    expect((await mutate({ action: "delete", confirmation: name }, viewerCookie)).statusCode).toBe(403);
    expect((await app.inject({ url: `/api/projects/${projectB}/lifecycle`, headers: { cookie: viewerCookie } })).statusCode).toBe(404);
    expect((await mutate({ action: "delete", confirmation: "wrong project" })).statusCode).toBe(400);
    expect((await mutate({ action: "archive" })).statusCode).toBe(200);
    expect((await app.inject({ url, headers: { cookie: ownerCookie } })).json()).toMatchObject({ archivedAt: expect.any(String), deletionBlocker: null });
    expect((await app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/actions/pause`,
      headers: { origin, cookie: ownerCookie },
      payload: { paused: false },
    })).json()).toMatchObject({ error: { code: "PROJECT_ARCHIVED" } });
    expect((await mutate({ action: "restore" })).json()).toEqual({ archivedAt: null });
    expect((await authDb.project.findUnique({ where: { id: project.id } }))?.paused).toBe(true);
    expect((await mutate({ action: "delete", confirmation: name })).json()).toEqual({ deleted: true });
    expect(await authDb.project.findUnique({ where: { id: project.id } })).toBeNull();
    expect(await authDb.systemAuditEvent.findFirst({ where: { projectId: project.id, action: "project.delete" } })).toMatchObject({ actorId: owner });
  });
});
