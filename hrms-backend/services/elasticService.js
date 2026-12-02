const { Client } = require('@elastic/elasticsearch');

const client = new Client({
  node: process.env.ELASTICSEARCH_NODE || 'http://127.0.0.1:9200',
  // Nếu bật security trên production, thêm auth: { username, password } hoặc tls config ở đây
});

// Service tich hop cong cu tim kiem toan van Full-text Search Elasticsearch
// Giai thich code khong thuan:
// - Su dung Elasticsearch Client de index noi dung tai lieu noi bo (PDF, Docx, Excel sau khi parse text).
// - multi_match query ket hop boost trong so: Tieu de duoc nhan diem uu tien cao nhat (title^3), noi dung khong dau (contentUnaccented^2).
// - fuzziness AUTO: Ap dung thuat toan Levenshtein Distance cho phep tim dung ket qua ngay ca khi nguoi dung go sai chinh ta 1-2 ky tu.

// Ham nay dung de kiem tra trang thai ket noi toi cum cluster Elasticsearch
const checkConnection = async () => {
  try {
    const health = await client.cluster.health({});
    console.log(`✅ Elasticsearch Connected! Cluster Status: ${health.status}`);
  } catch (error) {
    console.error('❌ Elasticsearch Connection Error:', error.message);
  }
};

// Ham nay dung de tu dong khoi tao index "documents" voi schema mapping kieu du lieu neu chua ton tai
const createIndexes = async () => {
  try {
    const indexExists = await client.indices.exists({ index: 'documents' });
    if (!indexExists) {
      await client.indices.create({
        index: 'documents',
        body: {
          mappings: {
            properties: {
              id: { type: 'keyword' },
              title: { type: 'text' },
              content: { type: 'text' }, // Mac dinh standard analyzer
              contentUnaccented: { type: 'text' },
              categoryId: { type: 'keyword' },
              senderId: { type: 'keyword' }
            }
          }
        }
      });
      console.log('✅ Index "documents" created successfully');
    }
  } catch (error) {
    console.error('❌ Error creating indexes:', error.message);
  }
};

const DOCUMENT_INDEX = 'documents';

// Chuan hoa payload tai lieu truoc khi ghi vao Elasticsearch
const buildDocumentBody = (doc) => ({
  id: doc.id,
  title: doc.title,
  content: doc.content || '',
  contentUnaccented: doc.contentUnaccented || '',
  categoryId: doc.categoryId ?? null,
  senderId: doc.senderId ?? null
});

// Ham nay dung de dong bo 1 tai lieu len Elasticsearch (khong ep refresh de tranh tao bao segment)
// Mac dinh Elasticsearch tu dong refresh moi 1 giay (refresh_interval = 1s)
const indexDocument = async (doc, { refresh = false, throwOnError = false } = {}) => {
  try {
    await client.index({
      index: DOCUMENT_INDEX,
      id: doc.id.toString(),
      document: buildDocumentBody(doc),
      ...(refresh ? { refresh } : {})
    });
  } catch (error) {
    console.error(`❌ Error indexing document ${doc.id}:`, error.message);
    if (throwOnError) throw error;
  }
};

// Ham nay dung de dong bo hang loat (index/delete) trong 1 Bulk API request duy nhat
// operations: Array<{ action: 'index', doc } | { action: 'delete', id }>
const bulkSyncDocuments = async (operations = [], { refresh = false } = {}) => {
  if (!Array.isArray(operations) || operations.length === 0) {
    return { processed: 0, errors: [] };
  }

  const bulkBody = [];
  for (const op of operations) {
    if (op.action === 'index' && op.doc && op.doc.id != null) {
      bulkBody.push({ index: { _index: DOCUMENT_INDEX, _id: op.doc.id.toString() } });
      bulkBody.push(buildDocumentBody(op.doc));
    } else if (op.action === 'delete' && op.id != null) {
      bulkBody.push({ delete: { _index: DOCUMENT_INDEX, _id: op.id.toString() } });
    }
  }

  if (bulkBody.length === 0) {
    return { processed: 0, errors: [] };
  }

  const response = await client.bulk({
    operations: bulkBody,
    ...(refresh ? { refresh } : {})
  });

  const failedItems = [];
  if (response.errors && Array.isArray(response.items)) {
    for (const item of response.items) {
      const actionKey = Object.keys(item)[0];
      const actionResult = item[actionKey];
      // Bo qua loi 404 khi xoa tai lieu chua tung duoc index
      if (actionKey === 'delete' && actionResult?.status === 404) {
        continue;
      }
      if (actionResult?.error) {
        failedItems.push({
          action: actionKey,
          id: actionResult._id,
          status: actionResult.status,
          error: actionResult.error
        });
      }
    }
  }

  if (failedItems.length > 0) {
    const err = new Error(`Elasticsearch bulk sync failed for ${failedItems.length}/${operations.length} item(s)`);
    err.failedItems = failedItems;
    throw err;
  }

  return { processed: operations.length, errors: [] };
};

// Ham nay dung cho script dong bo toan bo du lieu (chia batch gui Bulk API, chi refresh 1 lan cuoi cung)
const bulkIndexDocuments = async (docs = [], { batchSize = 500, refreshAfterAll = true, onBatch } = {}) => {
  let synced = 0;
  for (let i = 0; i < docs.length; i += batchSize) {
    const chunk = docs.slice(i, i + batchSize);
    const operations = chunk.map((doc) => ({ action: 'index', doc }));
    await bulkSyncDocuments(operations, { refresh: false });
    synced += chunk.length;
    if (typeof onBatch === 'function') {
      onBatch(synced, docs.length);
    }
  }

  if (refreshAfterAll && synced > 0) {
    await client.indices.refresh({ index: DOCUMENT_INDEX });
  }

  return synced;
};

// Ham nay dung de tim kiem tai lieu toan van theo tu khoa, ho tro do khop gan dung (fuzzy) va tra ve danh sach ID tai lieu
const searchDocuments = async (keyword) => {
  try {
    // Tim kiem trong title, content va contentUnaccented
    const result = await client.search({
      index: DOCUMENT_INDEX,
      body: {
        query: {
          multi_match: {
            query: keyword,
            fields: ['title^3', 'content', 'contentUnaccented^2'], // title duoc uu tien diem cao hon (boost: 3)
            fuzziness: 'AUTO' // Cho phep sai chinh ta nhe
          }
        },
        _source: ['id'] // Chi lay ID de toi uu hieu nang
      }
    });
    
    // Trich xuat danh sach ID tu hits
    const hits = result.hits.hits;
    return hits.map(hit => hit._source.id);
  } catch (error) {
    console.error('❌ Error searching documents:', error.message);
    return [];
  }
};

// Ham nay dung de xoa chi muc tai lieu khoi Elasticsearch khi tai lieu bi xoa khoi CSDL (khong ep refresh)
const deleteDocument = async (docId, { refresh = false, throwOnError = false } = {}) => {
  try {
    await client.delete({
      index: DOCUMENT_INDEX,
      id: docId.toString(),
      ...(refresh ? { refresh } : {})
    });
  } catch (error) {
    // Bo qua loi 404 neu tai lieu chua tung duoc index
    if (error?.meta?.statusCode !== 404) {
      console.error(`❌ Error deleting document ${docId} from Elasticsearch:`, error.message);
      if (throwOnError) throw error;
    }
  }
};

module.exports = {
  client,
  checkConnection,
  createIndexes,
  indexDocument,
  bulkSyncDocuments,
  bulkIndexDocuments,
  searchDocuments,
  deleteDocument
};
