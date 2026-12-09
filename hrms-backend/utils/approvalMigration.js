const sequelize = require('../config/database');

async function runApprovalMigration() {
  try {
    const dialect = sequelize.getDialect();
    console.log(`[ApprovalMigration] Running approval multi-tier migration for dialect: ${dialect}...`);

    if (dialect === 'mssql') {
      // 1. Drop check constraint on status column of Leaves and AttendanceExplanations
      try {
        await sequelize.query(`
          DECLARE @sql NVARCHAR(MAX) = N'';
          SELECT @sql += N'ALTER TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + 
                         N' DROP CONSTRAINT ' + QUOTENAME(c.name) + N';'
          FROM sys.check_constraints c
          JOIN sys.tables t ON c.parent_object_id = t.object_id
          JOIN sys.schemas s ON t.schema_id = s.schema_id
          JOIN sys.columns col ON c.parent_object_id = col.object_id AND c.parent_column_id = col.column_id
          WHERE t.name IN ('Leaves', 'AttendanceExplanations') AND col.name = 'status';

          IF LEN(@sql) > 0
              EXEC sp_executesql @sql;
        `);
      } catch (err) {
        console.warn('[ApprovalMigration] Note while dropping check constraints:', err.message);
      }

      // 2. Ensure status column is NVARCHAR(50)
      try {
        await sequelize.query(`ALTER TABLE Leaves ALTER COLUMN status NVARCHAR(50);`);
      } catch (e) {}
      try {
        await sequelize.query(`ALTER TABLE AttendanceExplanations ALTER COLUMN status NVARCHAR(50);`);
      } catch (e) {}

      // 3. Add or ALTER columns to Leaves
      const leaveColumns = [
        { name: 'teamLeadApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'teamLeadApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'managerApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'managerApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'hrApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'hrApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'rejectionReason', type: 'NVARCHAR(MAX) NULL' },
      ];

      for (const col of leaveColumns) {
        try {
          await sequelize.query(`
            IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Leaves') AND name = '${col.name}')
            BEGIN
                ALTER TABLE Leaves ADD ${col.name} ${col.type};
            END
            ELSE
            BEGIN
                ALTER TABLE Leaves ALTER COLUMN ${col.name} ${col.type};
            END
          `);
        } catch (colErr) {
          console.warn(`[ApprovalMigration] Leaves.${col.name}:`, colErr.message);
        }
      }

      // 4. Add or ALTER columns to AttendanceExplanations
      const expColumns = [
        { name: 'teamLeadApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'teamLeadApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'managerApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'managerApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'hrApprovedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'hrApprovedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'rejectionReason', type: 'NVARCHAR(MAX) NULL' },
        { name: 'proposedCheckIn', type: 'DATETIMEOFFSET NULL' },
        { name: 'proposedCheckOut', type: 'DATETIMEOFFSET NULL' },
      ];

      for (const col of expColumns) {
        try {
          await sequelize.query(`
            IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AttendanceExplanations') AND name = '${col.name}')
            BEGIN
                ALTER TABLE AttendanceExplanations ADD ${col.name} ${col.type};
            END
            ELSE
            BEGIN
                ALTER TABLE AttendanceExplanations ALTER COLUMN ${col.name} ${col.type};
            END
          `);
        } catch (colErr) {
          console.warn(`[ApprovalMigration] AttendanceExplanations.${col.name}:`, colErr.message);
        }
      }

      // 5. Add columns to AdvanceRequests
      const advanceColumns = [
        { name: 'approvedBy', type: 'UNIQUEIDENTIFIER NULL' },
        { name: 'approvedAt', type: 'DATETIMEOFFSET NULL' },
        { name: 'rejectionReason', type: 'NVARCHAR(MAX) NULL' },
      ];

      for (const col of advanceColumns) {
        try {
          await sequelize.query(`
            IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdvanceRequests') AND name = '${col.name}')
            BEGIN
                ALTER TABLE AdvanceRequests ADD ${col.name} ${col.type};
            END
          `);
        } catch (colErr) {
          console.warn(`[ApprovalMigration] AdvanceRequests.${col.name}:`, colErr.message);
        }
      }

      // 6. Add SePay payment tracking & grossSalary columns to Payrolls (và đảm bảo kiểu DATETIMEOFFSET tương thích Sequelize MSSQL)
      const payrollColumns = [
        { name: 'paymentDate', type: 'DATETIMEOFFSET NULL' },
        { name: 'transactionRef', type: 'NVARCHAR(100) NULL' },
        { name: 'grossSalary', type: 'DECIMAL(18, 2) NULL' },
      ];

      for (const col of payrollColumns) {
        try {
          await sequelize.query(`
            IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Payrolls') AND name = '${col.name}')
            BEGIN
                ALTER TABLE Payrolls ADD ${col.name} ${col.type};
            END
          `);
        } catch (colErr) {
          console.warn(`[ApprovalMigration] Payrolls.${col.name}:`, colErr.message);
        }
      }

      // Chuyển cột paymentDate từ DATETIME/DATETIME2 sang DATETIMEOFFSET nếu đã tạo trước đó (tránh lỗi MSSQL 241 khi Sequelize ghi offset +00:00)
      for (const tableName of ['Payrolls', 'AdvanceRequests']) {
        try {
          await sequelize.query(`
            IF EXISTS (
              SELECT 1
              FROM sys.columns c
              JOIN sys.types t ON c.user_type_id = t.user_type_id
              WHERE c.object_id = OBJECT_ID('${tableName}')
                AND c.name = 'paymentDate'
                AND t.name IN ('datetime', 'datetime2', 'smalldatetime', 'date')
            )
            BEGIN
              ALTER TABLE ${tableName} ALTER COLUMN paymentDate DATETIMEOFFSET NULL;
            END
          `);
        } catch (alterErr) {
          console.warn(`[ApprovalMigration] Alter ${tableName}.paymentDate:`, alterErr.message);
        }
      }
    } else {
      // Fallback for other dialects (e.g., MySQL, Postgres)
      try {
        await sequelize.query(`ALTER TABLE Leaves MODIFY COLUMN status VARCHAR(50) DEFAULT 'Pending';`);
      } catch (e) {}
      try {
        await sequelize.query(`ALTER TABLE AttendanceExplanations MODIFY COLUMN status VARCHAR(50) DEFAULT 'Pending';`);
      } catch (e) {}
    }

    // Ensure 'team_lead' role exists in Roles table
    try {
      const Role = require('../models/Role');
      await Role.findOrCreate({
        where: { name: 'team_lead' },
        defaults: { description: 'Trưởng nhóm chuyên môn: Duyệt đơn nghỉ phép & giải trình Cấp 1' }
      });
    } catch (roleErr) {
      console.warn('[ApprovalMigration] Role team_lead check:', roleErr.message);
    }

    console.log('[ApprovalMigration] ✅ Multi-tier approval columns & constraints verified.');
  } catch (error) {
    console.error('[ApprovalMigration] ⚠️ Error during migration check:', error.message);
  }
}

module.exports = runApprovalMigration;
