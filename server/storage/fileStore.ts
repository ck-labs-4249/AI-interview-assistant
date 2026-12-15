import fs from 'node:fs/promises';
import path from 'node:path';
import { InterviewSession, InterviewSessionSchema } from '../../shared/types.ts';
import { z } from 'zod';

export interface SessionRepository {
  list(): Promise<InterviewSession[]>;
  getById(id: string): Promise<InterviewSession | undefined>;
  save(session: InterviewSession): Promise<void>;
  clear(): Promise<void>;
}

const SessionsArraySchema = z.array(InterviewSessionSchema);

export class JsonFileSessionStore implements SessionRepository {
  private readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath = path.resolve(process.cwd(), 'data', 'sessions.json')) {
    this.filePath = filePath;
  }

  private async readAllUnsafe(): Promise<InterviewSession[]> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      if (!raw.trim()) return [];
      const parsed = JSON.parse(raw);
      return SessionsArraySchema.parse(parsed);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return [];
      }
      throw err;
    }
  }

  private async writeAllUnsafe(sessions: InterviewSession[]): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(sessions, null, 2), 'utf-8');
    await fs.rename(tmpPath, this.filePath);
  }

  async list(): Promise<InterviewSession[]> {
    await this.writeQueue;
    return this.readAllUnsafe();
  }

  async getById(id: string): Promise<InterviewSession | undefined> {
    const sessions = await this.list();
    return sessions.find((s) => s.id === id);
  }

  async save(session: InterviewSession): Promise<void> {
    const task = this.writeQueue.then(async () => {
      const sessions = await this.readAllUnsafe();
      const idx = sessions.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        sessions[idx] = session;
      } else {
        sessions.push(session);
      }
      await this.writeAllUnsafe(sessions);
    });
    this.writeQueue = task.catch(() => {});
    return task;
  }

  async clear(): Promise<void> {
    const task = this.writeQueue.then(async () => {
      await this.writeAllUnsafe([]);
    });
    this.writeQueue = task.catch(() => {});
    return task;
  }
}

export class InMemorySessionStore implements SessionRepository {
  private sessions: InterviewSession[] = [];

  async list(): Promise<InterviewSession[]> {
    return this.sessions.map((s) => structuredClone(s));
  }

  async getById(id: string): Promise<InterviewSession | undefined> {
    const found = this.sessions.find((s) => s.id === id);
    return found ? structuredClone(found) : undefined;
  }

  async save(session: InterviewSession): Promise<void> {
    const copy = structuredClone(session);
    const idx = this.sessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) {
      this.sessions[idx] = copy;
    } else {
      this.sessions.push(copy);
    }
  }

  async clear(): Promise<void> {
    this.sessions = [];
  }
}
