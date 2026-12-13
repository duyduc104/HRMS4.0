const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const Employee = require('./Employee');

const AttendanceExplanation = sequelize.define('AttendanceExplanation', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  employeeId: {
    type: DataTypes.UUID,
    allowNull: false,
    references: { model: Employee, key: 'id' }
  },
  date: {
    type: DataTypes.DATEONLY,
    allowNull: false,
  },
  type: {
    type: DataTypes.ENUM('Late', 'Missing_Punch', 'Leave_Early'),
    allowNull: false,
  },
  reason: {
    type: DataTypes.TEXT,
  },
  status: {
    type: DataTypes.STRING(50),
    defaultValue: 'Pending',
  },
  teamLeadApprovedBy: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  teamLeadApprovedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  managerApprovedBy: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  managerApprovedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  hrApprovedBy: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  hrApprovedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  approvedBy: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  rejectionReason: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  proposedCheckIn: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  proposedCheckOut: {
    type: DataTypes.DATE,
    allowNull: true,
  }
}, {
  tableName: 'AttendanceExplanations',
  timestamps: true,
  indexes: [
    {
      name: 'idx_att_exp_emp_date',
      fields: ['employeeId', 'date'],
    },
  ],
});

module.exports = AttendanceExplanation;
