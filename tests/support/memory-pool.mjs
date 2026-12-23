import { PGlite } from '@electric-sql/pglite';

// PostgreSQL SQL engine with no socket, credentials or persistent database.
export class MemoryPool {
  static instance;
  database = new PGlite();
  queue = Promise.resolve();

  constructor() {
    MemoryPool.instance = this;
  }

  async connect() {
    const previous = this.queue;
    let unlock;
    this.queue = new Promise((resolve) => { unlock = resolve; });
    await previous;
    return { query: this.execute.bind(this), release: unlock };
  }

  async execute(sql, params) {
    // PGlite has one connection; the queue above models exclusive transactions.
    if (/^SELECT pg_advisory_(?:xact_)?(?:un)?lock/.test(sql)) return { rows: [], rowCount: 1 };
    const result = params?.length
      ? await this.database.query(sql, params)
      : (await this.database.exec(sql)).at(-1);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  }

  async query(sql, params) {
    const client = await this.connect();
    try { return await client.query(sql, params); }
    finally { client.release(); }
  }

  async end() { await this.database.close(); }
}
