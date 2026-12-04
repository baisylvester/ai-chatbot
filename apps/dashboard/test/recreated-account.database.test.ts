import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createPool } from "@chatbot/database";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/mail-agent", () => ({ mailSetup: () => ({ modelReady: true, provider: "gemini", model: "gemini-flash-latest" }) }));
import { upsertUser } from "@chatbot/core";
import { provisionNativeAccount } from "../src/lib/native-onboarding";

it.runIf(Boolean(process.env.IDENTITY_DATABASE_TEST_URL))("recreates a verified identity without inheriting private data; refuses unverified or active-owner collisions", async () => {
  const pool = createPool(process.env.IDENTITY_DATABASE_TEST_URL!, 1), db = await pool.connect();
  const oldId = randomUUID(), newId = randomUUID(), blockedId = randomUUID(), unverifiedId = randomUUID();
  const email = "recreated-" + newId + "@example.invalid", blockedEmail = "unverified-" + blockedId + "@example.invalid";
  try {
    await db.query("begin");
    await db.query("insert into public.users(id,email) values($1,$2),($3,$4)", [oldId,email,blockedId,blockedEmail]);
    const oldAssistant = await provisionNativeAccount(db, { id: oldId });
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,null)", [newId,email,unverifiedId,blockedEmail]);
    await upsertUser(db, { id: newId, email: email.toUpperCase(), name: "Synthetic verification account" });
    expect((await db.query("select email from public.users where id=$1", [oldId])).rows[0].email).toBe("deleted-" + oldId + "@account.invalid");
    const freshAssistant = await provisionNativeAccount(db, { id: newId });
    expect(freshAssistant.chatbotId).not.toBe(oldAssistant.chatbotId);
    await upsertUser(db, { id: newId, email });
    expect(await provisionNativeAccount(db, { id: newId })).toEqual(freshAssistant);
    expect((await db.query("select user_id from public.native_accounts where user_id=any($1::uuid[]) order by user_id", [[oldId,newId]])).rows.map(r => r.user_id).sort()).toEqual([oldId,newId].sort());
    await db.query("savepoint isolation_check");
    await db.query("set local role chatbot_app");
    await db.query("select set_config('app.user_id',$1,true)", [newId]);
    expect((await db.query("select public_id from public.chatbots where public_id=any($1::text[])", [[oldAssistant.chatbotId,freshAssistant.chatbotId]])).rows.map(r => r.public_id)).toEqual([freshAssistant.chatbotId]);
    await db.query("rollback to savepoint isolation_check");

    await db.query("savepoint unverified_check");
    await expect(upsertUser(db, { id: unverifiedId, email: blockedEmail })).rejects.toMatchObject({ code: "23505", constraint: "users_email_key" });
    await db.query("rollback to savepoint unverified_check");
    expect((await db.query("select email from public.users where id=$1", [blockedId])).rows[0].email).toBe(blockedEmail);

    const activeId = randomUUID(), callerId = randomUUID(), activeEmail = "active-" + activeId + "@example.invalid";
    await db.query("insert into public.users(id,email) values($1,$2)", [activeId,activeEmail]);
    await db.query("insert into auth.users(id,email,email_confirmed_at,is_sso_user) values($1,$2,now(),true),($3,$2,now(),false)", [activeId,activeEmail,callerId]);
    await db.query("savepoint active_check");
    await expect(upsertUser(db, { id: callerId, email: activeEmail })).rejects.toMatchObject({ code: "23505", constraint: "users_email_key" });
    await db.query("rollback to savepoint active_check");
    expect((await db.query("select email from public.users where id=$1", [activeId])).rows[0].email).toBe(activeEmail);
    console.info("IDENTITY_REGRESSION verifiedRecreation=true caseInsensitive=true idempotent=true privateDataIsolated=true unverifiedRejected=true activeOwnerPreserved=true");
  } finally {
    await db.query("rollback").catch(() => {});
    db.release();
    await pool.end();
  }
}, 60_000);