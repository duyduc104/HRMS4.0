// Service quan ly hang doi bat dong bo + gom lo (Micro-batching Bulk) dong bo tai lieu len Elasticsearch
// Giai thich code khong thuan:
// - Thay vi goi index/delete tung tai lieu mot truc tiep trong HTTP request CRUD, cac thay doi duoc gom vao buffer Map theo docId.
// - Map theo docId giup tu dong khu trung (deduplicate): neu 1 tai lieu bi sua/xoa nhieu lan trong 1.5s thi chi gui trang thai cuoi cung.
// - Khi du so luong (ELASTIC_BATCH_SIZE) hoac het cua so thoi gian (ELASTIC_FLUSH_INTERVAL_MS), buffer day 1 batch job duy nhat vao Bull Queue.
// - Worker truy van SQL 1 lan (WHERE id IN (...)) cho ca batch va goi Elasticsearch Bulk API 1 request duy nhat, co auto-retry exponential backoff.
// - Neu Redis/Bull khong kha dung trong 1 giay, tu dong fallback chay batch bat dong bo de khong chan request chinh.

const Queue = require('bull');
const { Op } = require('sequelize');
const { Document } = require('../models');
const elasticService = require('./elasticService');

const BATCH_MAX_SIZE = parseInt(process.env.ELASTIC_BATCH_SIZE || '50', 10);
const FLUSH_INTERVAL_MS = parseInt(process.env.ELASTIC_FLUSH_INTERVAL_MS || '1500', 10);
const WORKER_CONCURRENCY = parseInt(process.env.ELASTIC_WORKER_CONCURRENCY || '2', 10);
const REDIS_ENQUEUE_TIMEOUT_MS = 1000;

const elasticSyncQueue = new Queue(
  'elastic-sync-queue',
  process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  {
    defaultJobOptions: {
      attempts: 5,
      backoff: {
        type: 'exponential',
        delay: 2000
      },
      removeOnComplete: 100,
      removeOnFail: 200
    }
  }
);

// Buffer gom lo tam thoi tren bo nho (key: docId, value: 'index' | 'delete')
const pendingOps = new Map();
let flushTimer = null;

// Ham xu ly 1 lo dong bo (1 SQL query + 1 Elasticsearch Bulk request cho ca lo)
const processBatch = async (operations = []) => {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { processed: 0 };
  }

  // Khu trung them 1 lan nua trong batch de dam bao moi docId chi co 1 hanh dong cuoi
  const deduped = new Map();
  for (const op of operations) {
    if (op && op.docId != null && (op.action === 'index' || op.action === 'delete')) {
      deduped.set(String(op.docId), op.action);
    }
  }

  const indexIds = [];
  const deleteIds = [];
  for (const [docId, action] of deduped.entries()) {
    if (action === 'index') {
      indexIds.push(docId);
    } else if (action === 'delete') {
      deleteIds.push(docId);
    }
  }

  const bulkOperations = [];

  // 1 SQL query duy nhat lay du lieu moi nhat cho toan bo doc can index
  if (indexIds.length > 0) {
    const docs = await Document.findAll({
      where: { id: { [Op.in]: indexIds } },
      attributes: ['id', 'title', 'content', 'contentUnaccented', 'categoryId', 'senderId']
    });

    for (const doc of docs) {
      bulkOperations.push({ action: 'index', doc });
    }
  }

  for (const id of deleteIds) {
    bulkOperations.push({ action: 'delete', id });
  }

  if (bulkOperations.length === 0) {
    return { processed: 0 };
  }

  const result = await elasticService.bulkSyncDocuments(bulkOperations, { refresh: false });
  console.log(
    `[Elastic Queue] ✅ Đã đồng bộ bulk ${result.processed} tài liệu (index: ${indexIds.length}, delete: ${deleteIds.length})`
  );
  return result;
};

// Dang ky Worker xu ly Bull Queue voi gioi han concurrency de tranh qua tai Elasticsearch
elasticSyncQueue.process(WORKER_CONCURRENCY, async (job) => {
  const { operations } = job.data || {};
  return processBatch(operations);
});

elasticSyncQueue.on('failed', (job, err) => {
  const count = job?.data?.operations?.length || 0;
  console.error(
    `[Elastic Queue] ❌ Batch job #${job?.id} (${count} docs) thất bại lần ${job?.attemptsMade}/${job?.opts?.attempts}: ${err.message}`
  );
});

elasticSyncQueue.on('error', (error) => {
  console.error('[Elastic Queue] Lỗi Redis:', error.message);
});

// Day toan bo buffer hien tai thanh 1 batch job duy nhat vao Bull Queue (co fallback neu Redis khong phan hoi)
const flushPendingOperations = async () => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  if (pendingOps.size === 0) {
    return { mode: 'empty', count: 0 };
  }

  const operations = Array.from(pendingOps.entries()).map(([docId, action]) => ({
    docId,
    action
  }));
  pendingOps.clear();

  try {
    await Promise.race([
      elasticSyncQueue.add({ operations }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis enqueue timeout')), REDIS_ENQUEUE_TIMEOUT_MS)
      )
    ]);
    return { mode: 'queue', count: operations.length };
  } catch (queueErr) {
    console.warn(
      `[Elastic Queue] ⚠️ Redis Queue không khả dụng (${queueErr.message}), fallback chạy bulk trực tiếp cho ${operations.length} tài liệu.`
    );
    setImmediate(() => {
      processBatch(operations).catch((err) => {
        console.error('[Elastic Queue] ❌ Lỗi fallback bulk sync:', err.message);
      });
    });
    return { mode: 'fallback', count: operations.length };
  }
};

// Ham noi bo: dua 1 thao tac vao buffer va kich hoat flush khi du lo hoac het thoi gian cho
const scheduleOperation = (docId, action) => {
  if (docId == null) return;
  pendingOps.set(String(docId), action);

  if (pendingOps.size >= BATCH_MAX_SIZE) {
    flushPendingOperations().catch((err) => {
      console.error('[Elastic Queue] ❌ Lỗi flush batch:', err.message);
    });
    return;
  }

  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushPendingOperations().catch((err) => {
        console.error('[Elastic Queue] ❌ Lỗi flush batch định kỳ:', err.message);
      });
    }, FLUSH_INTERVAL_MS);

    if (typeof flushTimer.unref === 'function') {
      flushTimer.unref();
    }
  }
};

// Dua tai lieu can tao/cap nhat chi muc vao hang doi dong bo (khong block HTTP request)
const enqueueIndexDocument = (docOrId) => {
  const docId = typeof docOrId === 'object' && docOrId !== null ? docOrId.id : docOrId;
  scheduleOperation(docId, 'index');
};

// Dua tai lieu can xoa chi muc vao hang doi dong bo (khong block HTTP request)
const enqueueDeleteDocument = (docId) => {
  scheduleOperation(docId, 'delete');
};

// Dong hang doi an toan khi tat server (flush not buffer con ton dong)
const shutdownElasticQueue = async () => {
  await flushPendingOperations();
  await elasticSyncQueue.close();
};

module.exports = {
  elasticSyncQueue,
  enqueueIndexDocument,
  enqueueDeleteDocument,
  flushPendingOperations,
  processBatch,
  shutdownElasticQueue,
  _pendingOps: pendingOps
};
