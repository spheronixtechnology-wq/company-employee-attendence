const LeaveRequest = require('../../models/LeaveRequest');
const LeaveBalance = require('../../models/LeaveBalance');
const LeaveType = require('../../models/LeaveType');
const { success, badRequest } = require('../../utils/response');
const { getCurrentYear } = require('../../utils/dateUtils');
const leaveService = require('../../services/leave.service');
const oneAtATime = require('../../middleware/oneAtATime');

const getLeaveTypes = async (req, res) => {
  try {
    const leaveTypes = await LeaveType.find({ isActive: true }).select('name code description annualQuota isPaid');
    return success(res, 'Leave types fetched', { leaveTypes });
  } catch (error) {
    console.error('Fetch leave types error:', error);
    return badRequest(res, 'Failed to fetch leave types');
  }
};

const getLeaveBalance = async (req, res) => {
  try {
    const userId = req.user._id;
    const year = getCurrentYear();
    let balances = await LeaveBalance.find({ userId, year }).populate('leaveTypeId');
    if (!balances || balances.length === 0) {
      await leaveService.initializeLeaveBalances(userId);
      balances = await LeaveBalance.find({ userId, year }).populate('leaveTypeId');
    }
    const leaveTypes = await LeaveType.find({ isActive: true }).select('name code description annualQuota isPaid');

    return success(res, 'Leave balance fetched', { balances, leaveTypes });
  } catch (error) {
    console.error('Fetch leave balance error:', error);
    return badRequest(res, 'Failed to fetch leave balance');
  }
};

const getMyLeaveRequests = async (req, res) => {
  try {
    const userId = req.user._id;
    const requests = await LeaveRequest.find({ userId }).populate('leaveTypeId').sort({ createdAt: -1 });
    
    return success(res, 'Leave requests fetched', { requests });
  } catch (error) {
    console.error('Fetch leave requests error:', error);
    return badRequest(res, 'Failed to fetch leave requests');
  }
};

const applyForLeave = async (req, res, next) => {
  try {
    const request = await leaveService.applyLeave({ ...req.body, userId: req.user._id });
    return success(res, 'Leave request submitted successfully', { request });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getLeaveTypes,
  getLeaveBalance,
  getMyLeaveRequests,
  applyForLeave: oneAtATime(applyForLeave, 'leave'),
};
