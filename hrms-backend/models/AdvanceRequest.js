const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const Employee = require('./Employee');

const AdvanceRequest = sequelize.define('AdvanceRequest', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  employeeId: {
    type: DataTypes.UUID,
    allowNull: false,
    references: {
      model: Employee,
      key: 'id',
    }
  },
  amount: {
    type: DataTypes.DECIMAL(18, 2),
    allowNull: false,
  },
  reason: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('Pending', 'Approved', 'Rejected'),
    defaultValue: 'Pending',
  },
  periodMonth: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  periodYear: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  isPaid: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
  },
  paymentDate: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  approvedBy: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  approvedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  rejectionReason: {
    type: DataTypes.TEXT,
    allowNull: true,
  }
}, {
  tableName: 'AdvanceRequests',
  timestamps: true,
  indexes: [
    {
      name: 'idx_adv_emp_period_status',
      fields: ['employeeId', 'periodYear', 'periodMonth', 'status'],
    },
    {
      name: 'idx_adv_emp_created',
      fields: ['employeeId', 'createdAt'],
    },
    {
      name: 'idx_adv_period_created',
      fields: ['periodYear', 'periodMonth', 'createdAt'],
    },
    {
      name: 'idx_adv_status_created',
      fields: ['status', 'createdAt'],
    },
  ],
});

module.exports = AdvanceRequest;
