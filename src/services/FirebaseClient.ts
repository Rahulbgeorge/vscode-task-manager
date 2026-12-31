import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import type {
  AgentQuestion,
  HostDevice,
  RegisteredDevice,
  RemoteTaskRequest,
  SyncedTask,
  SyncedWorkspaceGroup,
  TaskCommand,
  TaskEvent,
} from '../types';
import { expandTilde } from '../utils/taskUtils';
import {
  type FirestoreValue,
  buildFcmNotificationPayload,
  decodeFirestoreFields,
  encodeFirestoreFields,
} from '../utils/replyUtils';

export interface ServiceAccountKey {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface FirestoreDocResponse {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export interface PushSendResult {
  sent: number;
  failed: number;
  staleTokenDeviceIds: string[];
  errors: string[];
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export class FirebaseClient {
  private readonly serviceAccount: ServiceAccountKey;
  private cachedToken?: { accessToken: string; expiresAtMs: number };

  constructor(serviceAccount: ServiceAccountKey) {
    if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
      throw new Error('Invalid Firebase service account JSON: missing project_id, client_email, or private_key.');
    }
    this.serviceAccount = serviceAccount;
  }

  public static fromFile(serviceAccountPath: string): FirebaseClient {
    const resolved = expandTilde(serviceAccountPath, os.homedir());
    if (!fs.existsSync(resolved)) {
      throw new Error(`Firebase service account key not found at: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw) as ServiceAccountKey;
    return new FirebaseClient(parsed);
  }

  public get projectId(): string {
    return this.serviceAccount.project_id;
  }

  private get firestoreBase(): string {
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(this.projectId)}/databases/(default)/documents`;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.accessToken;
    }

    const tokenUri = this.serviceAccount.token_uri || 'https://oauth2.googleapis.com/token';
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: this.serviceAccount.client_email,
        scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );

    const signingInput = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = base64UrlEncode(signer.sign(this.serviceAccount.private_key));
    const assertion = `${signingInput}.${signature}`;

    const res = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Firebase OAuth2 token exchange failed (${res.status}): ${body}`);
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    const expiresInSec = data.expires_in ?? 3600;
    this.cachedToken = {
      accessToken: data.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    };
    return data.access_token;
  }

  private async requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    const token = await this.getAccessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Firebase API error (${res.status}) ${url}: ${body}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // -------------------------------------------------------------------------
  // Firestore CRUD Helpers
  // -------------------------------------------------------------------------

  public async setDoc(docPath: string, data: Record<string, unknown>, merge = true): Promise<void> {
    const cleanPath = docPath.replace(/^\/+/, '');
    const fieldKeys = Object.keys(data).filter((k) => data[k] !== undefined);
    const updateMask = merge && fieldKeys.length > 0
      ? `?${fieldKeys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')}`
      : '';
    await this.requestJson(`${this.firestoreBase}/${cleanPath}${updateMask}`, {
      method: 'PATCH',
      body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
    });
  }

  public async getDoc<T>(docPath: string): Promise<T | null> {
    const cleanPath = docPath.replace(/^\/+/, '');
    const token = await this.getAccessToken();
    const res = await fetch(`${this.firestoreBase}/${cleanPath}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Firestore getDoc failed (${res.status}): ${body}`);
    }
    const doc = (await res.json()) as FirestoreDocResponse;
    return decodeFirestoreFields<T>(doc.fields);
  }

  public async listCollection<T>(collectionPath: string, pageSize = 100): Promise<T[]> {
    const cleanPath = collectionPath.replace(/^\/+/, '');
    const token = await this.getAccessToken();
    const res = await fetch(`${this.firestoreBase}/${cleanPath}?pageSize=${pageSize}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Firestore listCollection failed (${res.status}): ${body}`);
    }
    const json = (await res.json()) as { documents?: FirestoreDocResponse[] };
    return (json.documents ?? []).map((d) => decodeFirestoreFields<T>(d.fields));
  }

  public async deleteDoc(docPath: string): Promise<void> {
    const cleanPath = docPath.replace(/^\/+/, '');
    await this.requestJson(`${this.firestoreBase}/${cleanPath}`, { method: 'DELETE' });
  }

  // -------------------------------------------------------------------------
  // Domain Operations
  // -------------------------------------------------------------------------

  public async upsertTask(task: SyncedTask): Promise<void> {
    await this.setDoc(`tasks/${task.code}`, task as unknown as Record<string, unknown>, true);
  }

  public async upsertWorkspaceGroup(group: SyncedWorkspaceGroup): Promise<void> {
    await this.setDoc(`workspaceGroups/${group.id}`, group as unknown as Record<string, unknown>, true);
  }

  public async deleteWorkspaceGroup(groupId: string): Promise<void> {
    await this.deleteDoc(`workspaceGroups/${groupId}`);
  }

  public async listWorkspaceGroups(): Promise<SyncedWorkspaceGroup[]> {
    return this.listCollection<SyncedWorkspaceGroup>('workspaceGroups');
  }

  public async upsertHostDevice(host: HostDevice): Promise<void> {
    await this.setDoc(`hostDevices/${host.hostId}`, host as unknown as Record<string, unknown>, true);
  }

  public async listTaskRequests(hostId: string): Promise<RemoteTaskRequest[]> {
    return this.listCollection<RemoteTaskRequest>(`hostDevices/${hostId}/taskRequests`);
  }

  public async updateTaskRequest(
    hostId: string,
    requestId: string,
    patch: Partial<RemoteTaskRequest>
  ): Promise<void> {
    await this.setDoc(
      `hostDevices/${hostId}/taskRequests/${requestId}`,
      patch as unknown as Record<string, unknown>,
      true
    );
  }

  public async upsertQuestion(question: AgentQuestion): Promise<void> {
    await this.setDoc(
      `tasks/${question.taskCode}/questions/${question.id}`,
      question as unknown as Record<string, unknown>,
      true
    );
  }

  public async getQuestion(taskCode: string, questionId: string): Promise<AgentQuestion | null> {
    return this.getDoc<AgentQuestion>(`tasks/${taskCode}/questions/${questionId}`);
  }

  public async listQuestions(taskCode: string): Promise<AgentQuestion[]> {
    return this.listCollection<AgentQuestion>(`tasks/${taskCode}/questions`);
  }

  public async addEvent(event: TaskEvent): Promise<void> {
    await this.setDoc(
      `tasks/${event.taskCode}/events/${event.id}`,
      event as unknown as Record<string, unknown>,
      false
    );
  }

  public async listCommands(taskCode: string): Promise<TaskCommand[]> {
    return this.listCollection<TaskCommand>(`tasks/${taskCode}/commands`);
  }

  public async markCommandProcessed(taskCode: string, commandId: string, status: 'processed' | 'failed'): Promise<void> {
    await this.setDoc(
      `tasks/${taskCode}/commands/${commandId}`,
      { status, processedAt: new Date().toISOString() },
      true
    );
  }

  public async listEnabledDevices(): Promise<RegisteredDevice[]> {
    const devices = await this.listCollection<RegisteredDevice>('devices');
    return devices.filter((d) => d && d.enabled && typeof d.fcmToken === 'string' && d.fcmToken.trim().length > 0);
  }

  // -------------------------------------------------------------------------
  // FCM HTTP v1 Push Sender
  // -------------------------------------------------------------------------

  public async sendPushToDevices(params: {
    title: string;
    body: string;
    taskCode: string;
    type: 'question' | 'milestone' | 'blocker' | 'test';
    priority: 'normal' | 'high' | 'urgent';
    questionId?: string;
    pwaUrl?: string;
  }): Promise<PushSendResult> {
    const devices = await this.listEnabledDevices();
    const result: PushSendResult = {
      sent: 0,
      failed: 0,
      staleTokenDeviceIds: [],
      errors: [],
    };

    if (devices.length === 0) return result;

    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.projectId)}/messages:send`;
    const token = await this.getAccessToken();

    await Promise.all(
      devices.map(async (device) => {
        const payload = buildFcmNotificationPayload({
          token: device.fcmToken,
          title: params.title,
          body: params.body,
          taskCode: params.taskCode,
          type: params.type,
          priority: params.priority,
          questionId: params.questionId,
          pwaUrl: params.pwaUrl,
        });

        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          });
          if (res.ok) {
            result.sent += 1;
            return;
          }
          const bodyText = await res.text();
          result.failed += 1;
          if (bodyText.includes('UNREGISTERED') || bodyText.includes('INVALID_ARGUMENT')) {
            result.staleTokenDeviceIds.push(device.deviceId);
            await this.setDoc(`devices/${device.deviceId}`, { enabled: false }, true).catch(() => {});
          }
          result.errors.push(`${device.deviceId}: ${res.status} ${bodyText.slice(0, 180)}`);
        } catch (err) {
          result.failed += 1;
          result.errors.push(`${device.deviceId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
    );

    return result;
  }
}
