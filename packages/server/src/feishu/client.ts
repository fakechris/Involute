/**
 * Talking to a Feishu (Lark) organisation.
 *
 * This is the directory side of Feishu: departments and the people in them.
 * It is a different thing from the sign-in flow in `auth-providers/feishu.ts`
 * — that one asks "who is this person?", this one asks "who is in the
 * organisation and where do they sit?".
 *
 * ## Which APIs
 *
 * An in-house app asks for a `tenant_access_token` with its app id and
 * secret, then reads the contact directory (`contact/v3`) with it. Every
 * Feishu reply carries `{ code, msg, data }`; `code !== 0` is a failure even
 * when the HTTP status is 200.
 *
 * Department ids are addressed as `open_department_id` (`od-...`), which does
 * not change when an administrator renames the custom department id. The root
 * of the organisation is the id `0`.
 *
 * ## Permissions
 *
 * The app needs the contact permissions for departments and people
 * (`contact:department.base:readonly`, `contact:user.base:readonly`), the
 * email permissions (`contact:user.email:readonly`,
 * `contact:user.enterprise_email:readonly`) for the address to come back at
 * all, and a **contact permission range** that covers the departments being
 * synchronised — a department outside the range answers with an error.
 *
 * ## Lark
 *
 * The international edition (Lark) is the same API on another domain. The
 * `domain` option swaps `feishu.cn` for `larksuite.com`.
 */

export interface FeishuClientOptions {
  appId: string;
  appSecret: string;
  /** `feishu.cn` (default) or `larksuite.com`. */
  domain?: string;
  /** Overridable for a test. */
  fetchImpl?: typeof fetch;
  /** How long a token is reused, in seconds. Feishu's own limit is 7200. */
  tokenTtlSeconds?: number;
}

export interface FeishuDepartment {
  /** Feishu's `open_department_id`; `0` is the root of the organisation. */
  departmentId: string;
  name: string;
  parentId: string | null;
}

export interface FeishuDirectoryUser {
  /** Feishu's id for the person inside this app. */
  openId: string | null;
  /** Stable across every app of the same developer — the identity we key on. */
  unionId: string | null;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  title: string | null;
  /** False once the person has resigned or left the organisation. */
  active: boolean;
  departmentIds: string[];
}

export const DEFAULT_FEISHU_DOMAIN = 'feishu.cn';
export const FEISHU_ROOT_DEPARTMENT_ID = '0';

const FEISHU_FETCH_TIMEOUT_MS = 20_000;
const FEISHU_PAGE_SIZE = 50;
const FEISHU_DEPARTMENT_ID_TYPE = 'open_department_id';
const FEISHU_USER_ID_TYPE = 'union_id';

/** `https://open.<domain>` — where the API lives. */
export function feishuApiBase(domain: string | null | undefined): string {
  return `https://open.${normalizeFeishuDomain(domain)}`;
}

/** `https://accounts.<domain>` — where the person is sent to sign in. */
export function feishuAccountsBase(domain: string | null | undefined): string {
  return `https://accounts.${normalizeFeishuDomain(domain)}`;
}

export function normalizeFeishuDomain(domain: string | null | undefined): string {
  const trimmed = (domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');

  return trimmed || DEFAULT_FEISHU_DOMAIN;
}

interface FeishuEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T;
}

interface FeishuTenantTokenResponse {
  code?: number;
  msg?: string;
  tenant_access_token?: string;
  expire?: number;
}

interface FeishuRawDepartment {
  department_id?: string;
  open_department_id?: string;
  name?: string;
  parent_department_id?: string;
}

interface FeishuDepartmentResult {
  department?: FeishuRawDepartment;
}

interface FeishuDepartmentListResult {
  has_more?: boolean;
  items?: FeishuRawDepartment[];
  page_token?: string;
}

export interface FeishuRawUser {
  avatar?: { avatar_72?: string; avatar_240?: string; avatar_origin?: string };
  department_ids?: string[];
  email?: string;
  enterprise_email?: string;
  job_title?: string;
  name?: string;
  open_id?: string;
  status?: {
    is_activated?: boolean;
    is_exited?: boolean;
    is_frozen?: boolean;
    is_resigned?: boolean;
    is_unjoin?: boolean;
  };
  union_id?: string;
}

interface FeishuUserListResult {
  has_more?: boolean;
  items?: FeishuRawUser[];
  page_token?: string;
}

interface FeishuUserResult {
  user?: FeishuRawUser;
}

export class FeishuError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'FeishuError';
  }
}

export class FeishuClient {
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenTtlSeconds: number;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(options: FeishuClientOptions) {
    this.appId = options.appId;
    this.appSecret = options.appSecret;
    this.apiBase = feishuApiBase(options.domain);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.tokenTtlSeconds = options.tokenTtlSeconds ?? 600;
  }

  /** The app's tenant access token, reused until it is close to expiring. */
  async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    const response = await this.fetchImpl(
      `${this.apiBase}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        signal: AbortSignal.timeout(FEISHU_FETCH_TIMEOUT_MS),
        body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
      },
    );

    const payload = (await readJson(response)) as FeishuTenantTokenResponse;

    if (!response.ok || (payload.code !== undefined && payload.code !== 0) || !payload.tenant_access_token) {
      throw new FeishuError(
        `Feishu access token request failed${
          payload.msg ? `: ${payload.msg}` : ` (status ${response.status})`
        }.`,
        payload.code,
      );
    }

    this.accessToken = payload.tenant_access_token;
    this.tokenExpiresAt = Date.now() + this.tokenTtlSeconds * 1000;
    return this.accessToken;
  }

  /** One department, by `open_department_id`; null when Feishu has none. */
  async getDepartment(departmentId: string): Promise<FeishuDepartment | null> {
    // The root has no record of its own that every app may read: the
    // organisation's top is addressed, not described.
    if (departmentId === FEISHU_ROOT_DEPARTMENT_ID) {
      return { departmentId, name: 'Root', parentId: null };
    }

    let result: FeishuDepartmentResult | undefined;

    try {
      result = await this.call<FeishuDepartmentResult>(
        `/contact/v3/departments/${encodeURIComponent(departmentId)}`,
        { department_id_type: FEISHU_DEPARTMENT_ID_TYPE },
      );
    } catch (error) {
      if (error instanceof FeishuError && isDepartmentNotFound(error)) {
        return null;
      }
      throw error;
    }

    return result?.department ? toDepartment(result.department) : null;
  }

  /**
   * The departments under one department.
   *
   * With `recursive`, the whole subtree is returned in one walk; without it,
   * only the departments directly underneath.
   */
  async listSubDepartments(
    departmentId: string,
    options: { recursive?: boolean } = {},
  ): Promise<FeishuDepartment[]> {
    const departments: FeishuDepartment[] = [];
    let pageToken: string | undefined;

    for (;;) {
      const query: Record<string, string> = {
        department_id_type: FEISHU_DEPARTMENT_ID_TYPE,
        fetch_child: options.recursive ? 'true' : 'false',
        page_size: String(FEISHU_PAGE_SIZE),
      };

      if (pageToken) {
        query.page_token = pageToken;
      }

      const result = await this.call<FeishuDepartmentListResult>(
        `/contact/v3/departments/${encodeURIComponent(departmentId)}/children`,
        query,
      );

      for (const raw of result?.items ?? []) {
        const department = toDepartment(raw);
        if (department) {
          departments.push(department);
        }
      }

      if (!result?.has_more || !result.page_token) {
        return departments;
      }

      pageToken = result.page_token;
    }
  }

  /**
   * The people directly in one department.
   *
   * Sub-departments are not included — Feishu reports each department's own
   * members only — so a caller that wants the whole subtree walks it.
   */
  async listDepartmentUsers(departmentId: string): Promise<FeishuDirectoryUser[]> {
    const users: FeishuDirectoryUser[] = [];
    let pageToken: string | undefined;

    for (;;) {
      const query: Record<string, string> = {
        department_id: departmentId,
        department_id_type: FEISHU_DEPARTMENT_ID_TYPE,
        page_size: String(FEISHU_PAGE_SIZE),
        user_id_type: FEISHU_USER_ID_TYPE,
      };

      if (pageToken) {
        query.page_token = pageToken;
      }

      const result = await this.call<FeishuUserListResult>(
        '/contact/v3/users/find_by_department',
        query,
      );

      for (const raw of result?.items ?? []) {
        users.push(toDirectoryUser(raw));
      }

      if (!result?.has_more || !result.page_token) {
        return users;
      }

      pageToken = result.page_token;
    }
  }

  /** A department and everything under it, by id. */
  async collectDepartmentTree(departmentId: string): Promise<FeishuDepartment[]> {
    const root = await this.getDepartment(departmentId);
    if (!root) {
      return [];
    }

    return [root, ...(await this.listSubDepartments(departmentId, { recursive: true }))];
  }

  /** The departments directly under the root of the organisation. */
  async listTopLevelDepartments(): Promise<FeishuDepartment[]> {
    return this.listSubDepartments(FEISHU_ROOT_DEPARTMENT_ID);
  }

  /**
   * The directory record of one person, by `union_id`.
   *
   * Used by sign-in to find the address the organisation gave someone when
   * the user-token profile does not carry one. Null when the app may not read
   * that person.
   */
  async getUserByUnionId(unionId: string): Promise<FeishuDirectoryUser | null> {
    const result = await this.call<FeishuUserResult>(
      `/contact/v3/users/${encodeURIComponent(unionId)}`,
      { department_id_type: FEISHU_DEPARTMENT_ID_TYPE, user_id_type: FEISHU_USER_ID_TYPE },
    );

    return result?.user ? toDirectoryUser(result.user) : null;
  }

  private async call<T>(path: string, query: Record<string, string>): Promise<T | undefined> {
    const accessToken = await this.getAccessToken();
    const url = new URL(`${this.apiBase}/open-apis${path}`);

    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }

    const response = await this.fetchImpl(url.toString(), {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(FEISHU_FETCH_TIMEOUT_MS),
    });

    const payload = (await readJson(response)) as FeishuEnvelope<T>;
    const code = payload.code;

    if (!response.ok || (code !== undefined && code !== 0)) {
      throw new FeishuError(
        `Feishu ${path} failed${payload.msg ? `: ${payload.msg}` : ''}${
          code !== undefined ? ` (code ${String(code)})` : ` (status ${response.status})`
        }.`,
        code,
      );
    }

    return payload.data;
  }
}

/**
 * Feishu's "get department" answers for a department that cannot be read.
 *
 * 40015 is "department not found" — a mapping entry for a department that has
 * since been deleted. 40004 is "no dept authority": the department exists but
 * lies outside the app's contact permission range, which reads the same to
 * the sync (nothing to import), so both are skipped with a warning rather
 * than aborting the whole run. Any other error still propagates.
 */
const DEPARTMENT_NOT_FOUND_CODES: ReadonlySet<number> = new Set([40004, 40015]);

function isDepartmentNotFound(error: FeishuError): boolean {
  return error.code !== undefined && DEPARTMENT_NOT_FOUND_CODES.has(error.code);
}

function toDepartment(raw: FeishuRawDepartment): FeishuDepartment | null {
  const id = raw.open_department_id ?? raw.department_id;
  if (!id) {
    return null;
  }

  const parent = raw.parent_department_id?.trim();

  return {
    departmentId: id,
    name: raw.name?.trim() || `Department ${id}`,
    parentId: parent || null,
  };
}

export function toDirectoryUser(raw: FeishuRawUser): FeishuDirectoryUser {
  const unionId = raw.union_id?.trim() || null;
  const openId = raw.open_id?.trim() || null;

  // A row with no `union_id` is kept: the person can still be a member, and
  // the engine counts them under "no identity" instead of losing them.
  return {
    active: raw.status?.is_resigned !== true && raw.status?.is_exited !== true,
    avatarUrl: raw.avatar?.avatar_240 ?? raw.avatar?.avatar_72 ?? raw.avatar?.avatar_origin ?? null,
    departmentIds: raw.department_ids ?? [],
    email: pickFeishuEmail(raw),
    name: raw.name?.trim() || unionId || openId || 'Unnamed',
    openId,
    title: raw.job_title?.trim() || null,
    unionId,
  };
}

/**
 * The address the organisation gave the person.
 *
 * `enterprise_email` is the mailbox the organisation provisioned; `email` is
 * the address the person filled in themselves. The organisation's own comes
 * first — it is the one that is always theirs — and the personal one is the
 * fallback. Sign-in and the directory sync use this one rule, so the same
 * person is the same row in both.
 */
export function pickFeishuEmail(raw: { email?: string | undefined; enterprise_email?: string | undefined }): string | null {
  return raw.enterprise_email?.trim().toLowerCase() || raw.email?.trim().toLowerCase() || null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return {};
  }
}
