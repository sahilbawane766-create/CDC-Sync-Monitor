import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CdcTableName,
  ChangeEvent,
  CustomerRecord,
  OrderRecord,
  ProductRecord,
} from './types';

export interface ProductInput {
  id?: string;
  name: string;
  category: string;
  price: number;
  quantity: number;
}

export interface CustomerInput {
  id?: string;
  name: string;
  email: string;
  tier: string;
}

export interface OrderInput {
  id?: string;
  customer_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: string;
}

export class SourceMutationService {
  constructor(private readonly sourceDb: DatabaseSync) {}

  private nextEventId(): string {
    return crypto.randomUUID();
  }

  private nextTxId(): string {
    return `tx_${crypto.randomBytes(6).toString('hex')}`;
  }

  private insertChangeEvent(params: {
    txId: string;
    tableName: CdcTableName;
    recordId: string;
    operation: 'INSERT' | 'UPDATE' | 'DELETE';
    beforeData: Record<string, unknown> | null;
    afterData: Record<string, unknown> | null;
    recordVersion: number;
    schemaVersion?: string;
    createdAt: string;
  }): ChangeEvent {
    const eventId = this.nextEventId();
    const schemaVersion = params.schemaVersion ?? '1.0.0';
    const result = this.sourceDb
      .prepare(
        `INSERT INTO change_log (
          event_id, transaction_id, table_name, record_id, operation,
          before_data, after_data, record_version, schema_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        eventId,
        params.txId,
        params.tableName,
        params.recordId,
        params.operation,
        params.beforeData ? JSON.stringify(params.beforeData) : null,
        params.afterData ? JSON.stringify(params.afterData) : null,
        params.recordVersion,
        schemaVersion,
        params.createdAt
      );

    return {
      sequence_number: Number(result.lastInsertRowid),
      event_id: eventId,
      transaction_id: params.txId,
      table_name: params.tableName,
      record_id: params.recordId,
      operation: params.operation,
      before_data: params.beforeData,
      after_data: params.afterData,
      record_version: params.recordVersion,
      schema_version: schemaVersion,
      created_at: params.createdAt,
    };
  }

  // Transactional product mutations
  public insertProduct(input: ProductInput, schemaVersion = '1.0.0'): { record: ProductRecord; event: ChangeEvent } {
    const id = input.id?.trim() || `prd_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const txId = this.nextTxId();
    const record: ProductRecord = {
      id,
      name: input.name.trim(),
      category: input.category.trim(),
      price: Number(input.price),
      quantity: Math.trunc(Number(input.quantity)),
      version: 1,
      updated_at: now,
      deleted_at: null,
    };

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      this.sourceDb
        .prepare(
          'INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)'
        )
        .run(record.id, record.name, record.category, record.price, record.quantity, record.updated_at);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'products',
        recordId: record.id,
        operation: 'INSERT',
        beforeData: null,
        afterData: record as unknown as Record<string, unknown>,
        recordVersion: 1,
        schemaVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public updateProduct(
    id: string,
    patch: Partial<Omit<ProductInput, 'id'>>,
    schemaVersion = '1.0.0'
  ): { record: ProductRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL')
        .get(id) as ProductRecord | undefined;

      if (!existing) {
        throw new Error(`Product ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const updated: ProductRecord = {
        id: existing.id,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        category: patch.category !== undefined ? patch.category.trim() : existing.category,
        price: patch.price !== undefined ? Number(patch.price) : existing.price,
        quantity: patch.quantity !== undefined ? Math.trunc(Number(patch.quantity)) : existing.quantity,
        version: nextVersion,
        updated_at: now,
        deleted_at: null,
      };

      this.sourceDb
        .prepare(
          'UPDATE products SET name = ?, category = ?, price = ?, quantity = ?, version = ?, updated_at = ? WHERE id = ?'
        )
        .run(updated.name, updated.category, updated.price, updated.quantity, updated.version, updated.updated_at, updated.id);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'products',
        recordId: updated.id,
        operation: 'UPDATE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: updated as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        schemaVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: updated, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteProduct(id: string): { record: ProductRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL')
        .get(id) as ProductRecord | undefined;

      if (!existing) {
        throw new Error(`Product ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const deleted: ProductRecord = {
        ...existing,
        version: nextVersion,
        updated_at: now,
        deleted_at: now,
      };

      this.sourceDb
        .prepare('UPDATE products SET version = ?, updated_at = ?, deleted_at = ? WHERE id = ?')
        .run(deleted.version, deleted.updated_at, deleted.deleted_at, deleted.id);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'products',
        recordId: deleted.id,
        operation: 'DELETE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: deleted as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: deleted, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  // Transactional customer mutations
  public insertCustomer(input: CustomerInput): { record: CustomerRecord; event: ChangeEvent } {
    const id = input.id?.trim() || `cus_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const txId = this.nextTxId();
    const record: CustomerRecord = {
      id,
      name: input.name.trim(),
      email: input.email.trim(),
      tier: input.tier.trim(),
      version: 1,
      updated_at: now,
      deleted_at: null,
    };

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      this.sourceDb
        .prepare(
          'INSERT INTO customers (id, name, email, tier, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?, NULL)'
        )
        .run(record.id, record.name, record.email, record.tier, record.updated_at);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'customers',
        recordId: record.id,
        operation: 'INSERT',
        beforeData: null,
        afterData: record as unknown as Record<string, unknown>,
        recordVersion: 1,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public updateCustomer(id: string, patch: Partial<Omit<CustomerInput, 'id'>>): { record: CustomerRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL')
        .get(id) as CustomerRecord | undefined;

      if (!existing) {
        throw new Error(`Customer ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const updated: CustomerRecord = {
        id: existing.id,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        email: patch.email !== undefined ? patch.email.trim() : existing.email,
        tier: patch.tier !== undefined ? patch.tier.trim() : existing.tier,
        version: nextVersion,
        updated_at: now,
        deleted_at: null,
      };

      this.sourceDb
        .prepare('UPDATE customers SET name = ?, email = ?, tier = ?, version = ?, updated_at = ? WHERE id = ?')
        .run(updated.name, updated.email, updated.tier, updated.version, updated.updated_at, updated.id);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'customers',
        recordId: updated.id,
        operation: 'UPDATE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: updated as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: updated, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteCustomer(id: string): { record: CustomerRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL')
        .get(id) as CustomerRecord | undefined;

      if (!existing) {
        throw new Error(`Customer ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const deleted: CustomerRecord = {
        ...existing,
        version: nextVersion,
        updated_at: now,
        deleted_at: now,
      };

      this.sourceDb
        .prepare('UPDATE customers SET version = ?, updated_at = ?, deleted_at = ? WHERE id = ?')
        .run(deleted.version, deleted.updated_at, deleted.deleted_at, deleted.id);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'customers',
        recordId: deleted.id,
        operation: 'DELETE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: deleted as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: deleted, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  // Transactional order mutations
  public insertOrder(input: OrderInput): { record: OrderRecord; event: ChangeEvent } {
    const id = input.id?.trim() || `ord_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const txId = this.nextTxId();
    const record: OrderRecord = {
      id,
      customer_id: input.customer_id.trim(),
      product_id: input.product_id.trim(),
      quantity: Math.trunc(Number(input.quantity)),
      total_amount: Number(input.total_amount),
      status: input.status.trim(),
      version: 1,
      updated_at: now,
      deleted_at: null,
    };

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      this.sourceDb
        .prepare(
          'INSERT INTO orders (id, customer_id, product_id, quantity, total_amount, status, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL)'
        )
        .run(
          record.id,
          record.customer_id,
          record.product_id,
          record.quantity,
          record.total_amount,
          record.status,
          record.updated_at
        );

      const event = this.insertChangeEvent({
        txId,
        tableName: 'orders',
        recordId: record.id,
        operation: 'INSERT',
        beforeData: null,
        afterData: record as unknown as Record<string, unknown>,
        recordVersion: 1,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public updateOrder(id: string, patch: Partial<Omit<OrderInput, 'id'>>): { record: OrderRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM orders WHERE id = ? AND deleted_at IS NULL')
        .get(id) as OrderRecord | undefined;

      if (!existing) {
        throw new Error(`Order ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const updated: OrderRecord = {
        id: existing.id,
        customer_id: patch.customer_id !== undefined ? patch.customer_id.trim() : existing.customer_id,
        product_id: patch.product_id !== undefined ? patch.product_id.trim() : existing.product_id,
        quantity: patch.quantity !== undefined ? Math.trunc(Number(patch.quantity)) : existing.quantity,
        total_amount: patch.total_amount !== undefined ? Number(patch.total_amount) : existing.total_amount,
        status: patch.status !== undefined ? patch.status.trim() : existing.status,
        version: nextVersion,
        updated_at: now,
        deleted_at: null,
      };

      this.sourceDb
        .prepare(
          'UPDATE orders SET customer_id = ?, product_id = ?, quantity = ?, total_amount = ?, status = ?, version = ?, updated_at = ? WHERE id = ?'
        )
        .run(
          updated.customer_id,
          updated.product_id,
          updated.quantity,
          updated.total_amount,
          updated.status,
          updated.version,
          updated.updated_at,
          updated.id
        );

      const event = this.insertChangeEvent({
        txId,
        tableName: 'orders',
        recordId: updated.id,
        operation: 'UPDATE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: updated as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: updated, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteOrder(id: string): { record: OrderRecord; event: ChangeEvent } {
    const now = new Date().toISOString();
    const txId = this.nextTxId();

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.sourceDb
        .prepare('SELECT * FROM orders WHERE id = ? AND deleted_at IS NULL')
        .get(id) as OrderRecord | undefined;

      if (!existing) {
        throw new Error(`Order ${id} not found or already deleted`);
      }

      const nextVersion = existing.version + 1;
      const deleted: OrderRecord = {
        ...existing,
        version: nextVersion,
        updated_at: now,
        deleted_at: now,
      };

      this.sourceDb
        .prepare('UPDATE orders SET version = ?, updated_at = ?, deleted_at = ? WHERE id = ?')
        .run(deleted.version, deleted.updated_at, deleted.deleted_at, deleted.id);

      const event = this.insertChangeEvent({
        txId,
        tableName: 'orders',
        recordId: deleted.id,
        operation: 'DELETE',
        beforeData: existing as unknown as Record<string, unknown>,
        afterData: deleted as unknown as Record<string, unknown>,
        recordVersion: nextVersion,
        createdAt: now,
      });

      this.sourceDb.exec('COMMIT');
      return { record: deleted, event };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }

  // Batch transactional workload generator (for 10/5/3 scenario & 1,000-change benchmark)
  public runControlledWorkload(params: {
    inserts: number;
    updates: number;
    deletes: number;
    prefix?: string;
  }): { insertedIds: string[]; updatedIds: string[]; deletedIds: string[]; lastSequence: number } {
    const prefix = params.prefix ?? 'wk';
    const categories = ['Compute', 'Storage', 'Networking', 'Security', 'Observability'];
    const insertedIds: string[] = [];
    const updatedIds: string[] = [];
    const deletedIds: string[] = [];
    let lastSequence = 0;

    this.sourceDb.exec('BEGIN IMMEDIATE');
    try {
      const activeProducts = this.sourceDb
        .prepare('SELECT * FROM products WHERE deleted_at IS NULL ORDER BY updated_at ASC')
        .all() as unknown as ProductRecord[];

      const insertStmt = this.sourceDb.prepare(
        'INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)'
      );
      const updateStmt = this.sourceDb.prepare(
        'UPDATE products SET name = ?, price = ?, quantity = ?, version = ?, updated_at = ? WHERE id = ?'
      );
      const deleteStmt = this.sourceDb.prepare(
        'UPDATE products SET version = ?, updated_at = ?, deleted_at = ? WHERE id = ?'
      );

      for (let i = 0; i < params.inserts; i++) {
        const now = new Date().toISOString();
        const id = `prd_${prefix}_${crypto.randomBytes(4).toString('hex')}`;
        const category = categories[i % categories.length];
        const record: ProductRecord = {
          id,
          name: `${category} Batch Node ${i + 1}`,
          category,
          price: Number((75 + (i % 120) * 1.5).toFixed(2)),
          quantity: 20 + (i % 80),
          version: 1,
          updated_at: now,
          deleted_at: null,
        };
        insertStmt.run(record.id, record.name, record.category, record.price, record.quantity, record.updated_at);
        const ev = this.insertChangeEvent({
          txId: this.nextTxId(),
          tableName: 'products',
          recordId: record.id,
          operation: 'INSERT',
          beforeData: null,
          afterData: record as unknown as Record<string, unknown>,
          recordVersion: 1,
          createdAt: now,
        });
        insertedIds.push(record.id);
        lastSequence = ev.sequence_number;
      }

      const updatablePool = activeProducts.slice(0, params.updates);
      for (let i = 0; i < updatablePool.length; i++) {
        const existing = updatablePool[i];
        const now = new Date().toISOString();
        const nextVersion = existing.version + 1;
        const updated: ProductRecord = {
          ...existing,
          price: Number((existing.price + 5.25).toFixed(2)),
          quantity: existing.quantity + 3,
          version: nextVersion,
          updated_at: now,
        };
        updateStmt.run(updated.name, updated.price, updated.quantity, updated.version, updated.updated_at, updated.id);
        const ev = this.insertChangeEvent({
          txId: this.nextTxId(),
          tableName: 'products',
          recordId: updated.id,
          operation: 'UPDATE',
          beforeData: existing as unknown as Record<string, unknown>,
          afterData: updated as unknown as Record<string, unknown>,
          recordVersion: nextVersion,
          createdAt: now,
        });
        updatedIds.push(updated.id);
        lastSequence = ev.sequence_number;
      }

      const deletablePool = activeProducts.slice(params.updates, params.updates + params.deletes);
      for (let i = 0; i < deletablePool.length; i++) {
        const existing = deletablePool[i];
        const now = new Date().toISOString();
        const nextVersion = existing.version + 1;
        const deleted: ProductRecord = {
          ...existing,
          version: nextVersion,
          updated_at: now,
          deleted_at: now,
        };
        deleteStmt.run(deleted.version, deleted.updated_at, deleted.deleted_at, deleted.id);
        const ev = this.insertChangeEvent({
          txId: this.nextTxId(),
          tableName: 'products',
          recordId: deleted.id,
          operation: 'DELETE',
          beforeData: existing as unknown as Record<string, unknown>,
          afterData: deleted as unknown as Record<string, unknown>,
          recordVersion: nextVersion,
          createdAt: now,
        });
        deletedIds.push(deleted.id);
        lastSequence = ev.sequence_number;
      }

      this.sourceDb.exec('COMMIT');
      return { insertedIds, updatedIds, deletedIds, lastSequence };
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      throw err;
    }
  }
}
