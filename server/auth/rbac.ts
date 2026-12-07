import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type express from 'express';

export type RbacRole = 'Viewer' | 'Operator' | 'Admin';

export type RbacPermission =
  | 'telemetry:read'
  | 'replica:read'
  | 'replication:control'
  | 'recovery:operate'
  | 'reconciliation:run'
  | 'schema:resolve'
  | 'benchmark:run'
  | 'source:write'
  | 'settings:write'
  | 'rbac:manage';

export const ROLE_PERMISSIONS: Record<RbacRole, readonly RbacPermission[]> = {
  Viewer: ['telemetry:read', 'replica:read'],
  Operator: [
    'telemetry:read',
    'replica:read',
    'replication:control',
    'recovery:operate',
    'reconciliation:run',
    'schema:resolve',
    'benchmark:run',
  ],
  Admin: [
    'telemetry:read',
    'replica:read',
    'replication:control',
    'recovery:operate',
    'reconciliation:run',
    'schema:resolve',
    'benchmark:run',
    'source:write',
    'settings:write',
    'rbac:manage',
  ],
};

export interface RbacUserPublic {
  id: string;
  email: string;
  display_name: string;
  role: RbacRole;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuthContext {
  authenticated: boolean;
  userId: string | null;
  email: string;
  displayName: string;
  role: RbacRole;
  permissions: readonly RbacPermission[];
}

export interface AuthenticatedRequest extends express.Request {
  auth?: AuthContext;
}

export class RbacService {
  private readonly sessionSecret: Buffer;

  constructor(private readonly replicaDb: DatabaseSync) {
    const envSecret = process.env.RBAC_SESSION_SECRET;
    this.sessionSecret = envSecret && envSecret.length >= 16
      ? Buffer.from(envSecret, 'utf8')
      : crypto.randomBytes(32);
  }

  private hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
    const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return { salt, hash: derived };
  }

  private verifyPassword(password: string, salt: string, expectedHash: string): boolean {
    const derived = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derived, expectedBuf);
  }

  private signToken(rawToken: string): string {
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(rawToken).digest('hex');
    return `${rawToken}.${sig}`;
  }

  private verifySignedToken(token: string): string | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [raw, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', this.sessionSecret).update(raw).digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    return raw;
  }

  private hashTokenForStorage(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  public isBootstrapRequired(): boolean {
    const envPasscode = process.env.RBAC_ADMIN_PASSCODE?.trim();
    if (envPasscode) return false;
    const row = this.replicaDb
      .prepare("SELECT COUNT(*) as cnt FROM rbac_users WHERE role = 'Admin' AND active = 1")
      .get() as { cnt: number };
    return row.cnt === 0;
  }

  public recordAudit(
    actorEmail: string,
    actorRole: string,
    action: string,
    resource: string,
    outcome: 'ALLOWED' | 'DENIED' | 'INFO',
    detail: string
  ): void {
    this.replicaDb
      .prepare(
        'INSERT INTO rbac_audit_log (actor_email, actor_role, action, resource, outcome, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(actorEmail, actorRole, action, resource, outcome, detail, new Date().toISOString());

    // Keep audit log bounded to latest 250 entries
    this.replicaDb.exec(
      'DELETE FROM rbac_audit_log WHERE id NOT IN (SELECT id FROM rbac_audit_log ORDER BY id DESC LIMIT 250)'
    );
  }

  public bootstrapAdmin(params: {
    email: string;
    displayName: string;
    password: string;
  }): { user: RbacUserPublic; token: string } {
    if (!this.isBootstrapRequired()) {
      throw new Error('BOOTSTRAP_LOCKED');
    }

    const email = params.email.trim().toLowerCase();
    const displayName = params.displayName.trim() || 'Infrastructure Admin';
    if (!email || !email.includes('@')) {
      throw new Error('A valid email address is required.');
    }
    if (!params.password || params.password.length < 8) {
      throw new Error('Admin password must be at least 8 characters.');
    }

    const now = new Date().toISOString();
    const id = `usr_${crypto.randomBytes(5).toString('hex')}`;
    const { salt, hash } = this.hashPassword(params.password);

    this.replicaDb.exec('BEGIN IMMEDIATE');
    try {
      const existingAdmin = this.replicaDb
        .prepare("SELECT COUNT(*) as cnt FROM rbac_users WHERE role = 'Admin' AND active = 1")
        .get() as { cnt: number };
      if (existingAdmin.cnt > 0) {
        throw new Error('BOOTSTRAP_LOCKED');
      }

      this.replicaDb
        .prepare(
          `INSERT INTO rbac_users (id, email, display_name, role, password_salt, password_hash, active, created_at, updated_at)
           VALUES (?, ?, ?, 'Admin', ?, ?, 1, ?, ?)`
        )
        .run(id, email, displayName, salt, hash, now, now);

      this.replicaDb.exec('COMMIT');
    } catch (err) {
      this.replicaDb.exec('ROLLBACK');
      throw err;
    }

    const user: RbacUserPublic = {
      id,
      email,
      display_name: displayName,
      role: 'Admin',
      active: true,
      created_at: now,
      updated_at: now,
    };

    const token = this.issueSession(user.id);
    this.recordAudit(user.email, user.role, 'BOOTSTRAP_ADMIN', 'rbac_users', 'INFO', 'Initial Admin account claimed.');
    return { user, token };
  }

  public login(emailInput: string, passwordInput: string): { user: RbacUserPublic; token: string } | null {
    const email = emailInput.trim().toLowerCase();
    if (!email || !passwordInput) return null;

    // Optional server-configured admin passcode override from process.env
    const envPasscode = process.env.RBAC_ADMIN_PASSCODE?.trim();
    if (envPasscode && passwordInput.length === envPasscode.length) {
      const a = Buffer.from(passwordInput, 'utf8');
      const b = Buffer.from(envPasscode, 'utf8');
      if (crypto.timingSafeEqual(a, b)) {
        let adminRow = this.replicaDb
          .prepare('SELECT * FROM rbac_users WHERE email = ?')
          .get(email) as
          | {
              id: string;
              email: string;
              display_name: string;
              role: RbacRole;
              active: number;
              created_at: string;
              updated_at: string;
            }
          | undefined;

        if (!adminRow) {
          const now = new Date().toISOString();
          const id = `usr_${crypto.randomBytes(5).toString('hex')}`;
          const { salt, hash } = this.hashPassword(crypto.randomBytes(24).toString('hex'));
          this.replicaDb
            .prepare(
              `INSERT INTO rbac_users (id, email, display_name, role, password_salt, password_hash, active, created_at, updated_at)
               VALUES (?, ?, 'Environment Admin', 'Admin', ?, ?, 1, ?, ?)`
            )
            .run(id, email, salt, hash, now, now);
          adminRow = {
            id,
            email,
            display_name: 'Environment Admin',
            role: 'Admin',
            active: 1,
            created_at: now,
            updated_at: now,
          };
        }

        if (adminRow.role === 'Admin' && adminRow.active === 1) {
          const user: RbacUserPublic = {
            id: adminRow.id,
            email: adminRow.email,
            display_name: adminRow.display_name,
            role: 'Admin',
            active: true,
            created_at: adminRow.created_at,
            updated_at: adminRow.updated_at,
          };
          const token = this.issueSession(user.id);
          this.recordAudit(user.email, user.role, 'LOGIN', 'rbac_sessions', 'ALLOWED', 'Authenticated via environment passcode.');
          return { user, token };
        }
      }
    }

    const row = this.replicaDb
      .prepare('SELECT * FROM rbac_users WHERE email = ? AND active = 1')
      .get(email) as
      | {
          id: string;
          email: string;
          display_name: string;
          role: RbacRole;
          password_salt: string;
          password_hash: string;
          active: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row || !this.verifyPassword(passwordInput, row.password_salt, row.password_hash)) {
      this.recordAudit(email, 'Anonymous', 'LOGIN', 'rbac_sessions', 'DENIED', 'Invalid credentials.');
      return null;
    }

    const user: RbacUserPublic = {
      id: row.id,
      email: row.email,
      display_name: row.display_name,
      role: row.role,
      active: Boolean(row.active),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };

    const token = this.issueSession(user.id);
    this.recordAudit(user.email, user.role, 'LOGIN', 'rbac_sessions', 'ALLOWED', 'Session issued.');
    return { user, token };
  }

  private issueSession(userId: string): string {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = this.hashTokenForStorage(rawToken);
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + 1000 * 60 * 60 * 12).toISOString();

    this.replicaDb
      .prepare('INSERT INTO rbac_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, expiresAt, createdAt);

    return this.signToken(rawToken);
  }

  public logout(bearerToken: string | null): void {
    if (!bearerToken) return;
    const raw = this.verifySignedToken(bearerToken);
    if (!raw) return;
    const tokenHash = this.hashTokenForStorage(raw);
    this.replicaDb.prepare('DELETE FROM rbac_sessions WHERE token_hash = ?').run(tokenHash);
  }

  public resolveAuthFromHeader(authHeader: string | undefined): AuthContext {
    const guestContext: AuthContext = {
      authenticated: false,
      userId: null,
      email: 'viewer-guest@cdc.local',
      displayName: 'Read-Only Viewer',
      role: 'Viewer',
      permissions: ROLE_PERMISSIONS.Viewer,
    };

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return guestContext;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const raw = this.verifySignedToken(token);
    if (!raw) {
      return guestContext;
    }

    const tokenHash = this.hashTokenForStorage(raw);
    const session = this.replicaDb
      .prepare(
        `SELECT s.expires_at, u.id, u.email, u.display_name, u.role, u.active
         FROM rbac_sessions s
         JOIN rbac_users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          expires_at: string;
          id: string;
          email: string;
          display_name: string;
          role: RbacRole;
          active: number;
        }
      | undefined;

    if (!session || session.active !== 1 || Date.parse(session.expires_at) <= Date.now()) {
      return guestContext;
    }

    return {
      authenticated: true,
      userId: session.id,
      email: session.email,
      displayName: session.display_name,
      role: session.role,
      permissions: ROLE_PERMISSIONS[session.role],
    };
  }

  public listUsers(): RbacUserPublic[] {
    const rows = this.replicaDb
      .prepare('SELECT id, email, display_name, role, active, created_at, updated_at FROM rbac_users ORDER BY created_at ASC')
      .all() as Array<{
      id: string;
      email: string;
      display_name: string;
      role: RbacRole;
      active: number;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      ...r,
      active: Boolean(r.active),
    }));
  }

  public createUser(params: {
    email: string;
    displayName: string;
    role: RbacRole;
    password: string;
    actor: AuthContext;
  }): RbacUserPublic {
    const email = params.email.trim().toLowerCase();
    const displayName = params.displayName.trim();
    if (!email || !email.includes('@')) throw new Error('Valid email address is required.');
    if (!displayName) throw new Error('Display name is required.');
    if (!['Viewer', 'Operator', 'Admin'].includes(params.role)) throw new Error('Invalid role.');
    if (!params.password || params.password.length < 8) throw new Error('Password must be at least 8 characters.');

    const now = new Date().toISOString();
    const id = `usr_${crypto.randomBytes(5).toString('hex')}`;
    const { salt, hash } = this.hashPassword(params.password);

    this.replicaDb
      .prepare(
        `INSERT INTO rbac_users (id, email, display_name, role, password_salt, password_hash, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(id, email, displayName, params.role, salt, hash, now, now);

    this.recordAudit(
      params.actor.email,
      params.actor.role,
      'CREATE_USER',
      `user:${email}`,
      'ALLOWED',
      `Created ${params.role} account for ${email}.`
    );

    return {
      id,
      email,
      display_name: displayName,
      role: params.role,
      active: true,
      created_at: now,
      updated_at: now,
    };
  }

  public updateUserRole(userId: string, newRole: RbacRole, actor: AuthContext): RbacUserPublic {
    if (!['Viewer', 'Operator', 'Admin'].includes(newRole)) throw new Error('Invalid role.');
    const existing = this.replicaDb
      .prepare('SELECT id, email, display_name, role, active, created_at FROM rbac_users WHERE id = ?')
      .get(userId) as
      | { id: string; email: string; display_name: string; role: RbacRole; active: number; created_at: string }
      | undefined;

    if (!existing) throw new Error('User not found.');
    if (existing.id === actor.userId && newRole !== 'Admin') {
      throw new Error('Admins cannot demote their own active account.');
    }

    const now = new Date().toISOString();
    this.replicaDb
      .prepare('UPDATE rbac_users SET role = ?, updated_at = ? WHERE id = ?')
      .run(newRole, now, userId);

    this.recordAudit(
      actor.email,
      actor.role,
      'UPDATE_ROLE',
      `user:${existing.email}`,
      'ALLOWED',
      `Changed role from ${existing.role} to ${newRole}.`
    );

    return {
      id: existing.id,
      email: existing.email,
      display_name: existing.display_name,
      role: newRole,
      active: Boolean(existing.active),
      created_at: existing.created_at,
      updated_at: now,
    };
  }

  public deleteUser(userId: string, actor: AuthContext): void {
    if (userId === actor.userId) {
      throw new Error('Cannot delete your own currently signed-in account.');
    }
    const existing = this.replicaDb.prepare('SELECT email, role FROM rbac_users WHERE id = ?').get(userId) as
      | { email: string; role: RbacRole }
      | undefined;
    if (!existing) throw new Error('User not found.');

    this.replicaDb.prepare('DELETE FROM rbac_sessions WHERE user_id = ?').run(userId);
    this.replicaDb.prepare('DELETE FROM rbac_users WHERE id = ?').run(userId);
    this.recordAudit(
      actor.email,
      actor.role,
      'DELETE_USER',
      `user:${existing.email}`,
      'ALLOWED',
      `Removed ${existing.role} user ${existing.email}.`
    );
  }

  public listAuditLog(limit = 40) {
    return this.replicaDb
      .prepare('SELECT * FROM rbac_audit_log ORDER BY id DESC LIMIT ?')
      .all(limit);
  }

  public attachAuthMiddleware = (
    req: AuthenticatedRequest,
    _res: express.Response,
    next: express.NextFunction
  ): void => {
    req.auth = this.resolveAuthFromHeader(req.header('Authorization'));
    next();
  };

  public requirePermission(permission: RbacPermission): express.RequestHandler {
    return (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction): void => {
      const auth = req.auth ?? this.resolveAuthFromHeader(req.header('Authorization'));
      if (!auth.permissions.includes(permission)) {
        const status = auth.authenticated ? 403 : 401;
        const message = auth.authenticated
          ? `Forbidden: role "${auth.role}" lacks required permission "${permission}".`
          : `Authentication required: sign in as Operator or Admin (missing "${permission}").`;
        this.recordAudit(
          auth.email,
          auth.role,
          `${req.method} ${req.path}`,
          permission,
          'DENIED',
          message
        );
        res.status(status).json({
          error: message,
          code: status === 401 ? 'AUTH_REQUIRED' : 'RBAC_FORBIDDEN',
          requiredPermission: permission,
          currentRole: auth.role,
        });
        return;
      }
      next();
    };
  }
}
