require('dotenv').config();
const { sequelize, Document } = require('../models');
const { checkConnection, createIndexes, bulkIndexDocuments } = require('../services/elasticService');

const syncDocuments = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ Connected to SQL Server');

    await checkConnection();
    await createIndexes();

    console.log('⏳ Đang lấy dữ liệu từ bảng Documents...');
    const documents = await Document.findAll({
      attributes: ['id', 'title', 'content', 'contentUnaccented', 'categoryId', 'senderId']
    });
    console.log(`Tìm thấy ${documents.length} tài liệu. Bắt đầu đồng bộ hàng loạt (Bulk API) lên Elasticsearch...`);

    const count = await bulkIndexDocuments(documents, {
      batchSize: 500,
      refreshAfterAll: true,
      onBatch: (synced, total) => {
        console.log(`🔄 Đã đồng bộ ${synced}/${total} tài liệu...`);
      }
    });

    console.log(`🎉 Đã đồng bộ thành công ${count} tài liệu lên Elasticsearch!`);
  } catch (error) {
    console.error('❌ Quá trình đồng bộ thất bại:', error);
  } finally {
    process.exit(0);
  }
};

syncDocuments();
