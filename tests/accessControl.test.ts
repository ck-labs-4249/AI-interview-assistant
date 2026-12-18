import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server/index.ts';
import { LLMSettingsService } from '../server/llm/settings.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';

async function startTestServer(adminToken?: string): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aimi-acl-'));
  const settings = new LLMSettingsService(path.join(dir, 'llm-settings.json'), {} as NodeJS.ProcessEnv);
  await settings.load();
  const app = createApp(new InMemorySessionStore(), null, settings, { adminToken });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

const TOKEN_A = 'client_token_user_aaaa_123456';
const TOKEN_B = 'client_token_user_bbbb_654321';

describe('会话隔离、列表摘要与管理员配置锁', () => {
  it('未带匿名凭证访问会话列表、创建会话与导出均返回 401（当配置了 adminToken 模拟公网）', async () => {
    const server = await startTestServer('secret-admin-pass');
    try {
      const listRes = await fetch(`${server.baseUrl}/api/sessions`);
      expect(listRes.status).toBe(401);

      const createRes = await fetch(`${server.baseUrl}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateName: '访客1', roleId: 'infosec-soc-ops' }),
      });
      expect(createRes.status).toBe(401);

      const exportRes = await fetch(`${server.baseUrl}/api/analytics/export`);
      expect(exportRes.status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('A 用户与 B 用户即使填相同昵称，会话读写完全隔离，且列表不返回全文', async () => {
    const server = await startTestServer('secret-admin-pass');
    try {
      const createA = await fetch(`${server.baseUrl}/api/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Token': TOKEN_A,
        },
        body: JSON.stringify({
          candidateName: '相同昵称',
          roleId: 'infosec-soc-ops',
          resumeText: '- 2024.09 在学校靶场复现过 SQL 注入',
        }),
      });
      expect(createA.status).toBe(201);
      const dataA = await createA.json();
      const sessionIdA = dataA.session.id as string;

      const createB = await fetch(`${server.baseUrl}/api/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Token': TOKEN_B,
        },
        body: JSON.stringify({
          candidateName: '相同昵称',
          roleId: 'infosec-soc-ops',
        }),
      });
      expect(createB.status).toBe(201);
      const dataB = await createB.json();
      const sessionIdB = dataB.session.id as string;

      // 列表各自只看得到自己的，且不包含 turns / resume / report 全文
      const listA = await (
        await fetch(`${server.baseUrl}/api/sessions`, {
          headers: { 'X-Client-Token': TOKEN_A },
        })
      ).json();
      expect(listA.sessions).toHaveLength(1);
      expect(listA.sessions[0].id).toBe(sessionIdA);
      expect(listA.sessions[0].turns).toBeUndefined();
      expect(listA.sessions[0].resume).toBeUndefined();
      expect(listA.sessions[0].report).toBeUndefined();

      // B 不能读 A，不能提交 A 的回答或反馈
      const getAbyB = await fetch(`${server.baseUrl}/api/sessions/${sessionIdA}`, {
        headers: { 'X-Client-Token': TOKEN_B },
      });
      expect(getAbyB.status).toBe(403);

      const postAnswerAbyB = await fetch(
        `${server.baseUrl}/api/sessions/${sessionIdA}/answer`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Token': TOKEN_B,
          },
          body: JSON.stringify({ answerText: '越权提交尝试', durationSec: 10 }),
        }
      );
      expect(postAnswerAbyB.status).toBe(403);

      const postFeedbackAbyB = await fetch(
        `${server.baseUrl}/api/sessions/${sessionIdA}/feedback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Token': TOKEN_B,
          },
          body: JSON.stringify({ accuracyRating: 1, helpfulnessRating: 1, comment: 'hack' }),
        }
      );
      expect(postFeedbackAbyB.status).toBe(403);

      // A 自己访问正常 200
      const getAbyA = await fetch(`${server.baseUrl}/api/sessions/${sessionIdA}`, {
        headers: { 'X-Client-Token': TOKEN_A },
      });
      expect(getAbyA.status).toBe(200);
      expect(sessionIdB).not.toBe(sessionIdA);
    } finally {
      await server.close();
    }
  });

  it('未授权不可读写 /api/settings；错口令返回 403；正确管理员口令可访问；公网转发头默认锁定', async () => {
    const serverWithAdmin = await startTestServer('my-strong-admin-token');
    try {
      const noToken = await fetch(`${serverWithAdmin.baseUrl}/api/settings`);
      expect(noToken.status).toBe(401);

      const wrongToken = await fetch(`${serverWithAdmin.baseUrl}/api/settings`, {
        headers: { 'X-Admin-Token': 'wrong' },
      });
      expect(wrongToken.status).toBe(403);

      const okRes = await fetch(`${serverWithAdmin.baseUrl}/api/settings`, {
        headers: { 'X-Admin-Token': 'my-strong-admin-token' },
      });
      expect(okRes.status).toBe(200);

      const healthAnon = await (await fetch(`${serverWithAdmin.baseUrl}/api/health`)).json();
      expect(healthAnon.settingsAdminOnly).toBe(true);
      expect(healthAnon.hasApiKey).toBeUndefined();
    } finally {
      await serverWithAdmin.close();
    }

    const serverNoToken = await startTestServer(undefined);
    try {
      const proxiedRes = await fetch(`${serverNoToken.baseUrl}/api/settings`, {
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      expect(proxiedRes.status).toBe(403);
    } finally {
      await serverNoToken.close();
    }
  });
});
