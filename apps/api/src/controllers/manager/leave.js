const Team = require('../../models/Team');
const User = require('../../models/User');
const LeaveRequest = require('../../models/LeaveRequest');
const LeaveType = require('../../models/LeaveType');
const LeaveBalance = require('../../models/LeaveBalance');
const leaveService = require('../../services/leave.service');
const { writeAuditLog } = require('../../services/audit.service');
const { getManagedTeams, getTeamMemberIds } = require('../../services/teamAccess.service');
const { emitToUser } = require('../../socket');
const { success, badRequest, forbidden, notFound, serverError } = require('../../utils/response');
const { getCurrentYear } = require('../../utils/dateUtils');
const { verifyManagerMemberAuthority } = require('./shared');

const getTeamLeaveRequests = async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return success(res, 'Fetched leave requests', { requests: [], counts: { total: 0, pending: 0, approved: 0, rejected: 0 } });

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    
    // Always fetch all to compute counts
    const allRequests = await LeaveRequest.find({ userId: { $in: memberIds } })
      .populate('userId', 'name email designation teamId')
      .populate('leaveTypeId', 'name code')
      .sort({ createdAt: -1 })
      .lean();

    const counts = {
      total: allRequests.length,
      pending: allRequests.filter(r => r.status === 'pending').length,
      approved: allRequests.filter(r => r.status === 'approved').length,
      rejected: allRequests.filter(r => r.status === 'rejected').length,
    };

    const requests = status === 'all' ? allRequests : allRequests.filter(r => r.status === status);

    return success(res, 'Fetched leave requests', { requests, counts });
  } catch (error) {
    console.error('getTeamLeaveRequests error:', error);
    return badRequest(res, 'Failed to fetch leave requests');
  }
};

const handleLeaveDecision = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { decision, decisionNote } = req.body;
    
    if (!['approved', 'rejected'].includes(decision)) {
      return badRequest(res, 'Decision must be approved or rejected');
    }

    const leave = await LeaveRequest.findById(id);
    if (!leave) return notFound(res, 'Leave request not found');

    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return forbidden(res, 'You do not manage any team');

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    if (!memberIds.map(m => m.toString()).includes(leave.userId.toString())) {
      return forbidden(res, 'This user is not in your team');
    }

    const updatedLeave = await leaveService.makeLeaveDecision({
      leaveId: id,
      decidedBy: req.user,
      decision,
      decisionNote
    });

    return success(res, `Leave request ${decision}`, { leave: updatedLeave });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

// --- TEAM LEAVE QUOTAS & BALANCES ---

/**
 * Get the current leave quotas configured for a specific team.
 * If not configured, returns the global LeaveType defaults.
 */
const getTeamLeaveQuotas = async (req, res) => {
  try {
    let teamId = req.params.teamId;
    const teams = await getManagedTeams(req.user);
    
    if (teamId === 'primary') {
      if (!teams || teams.length === 0) {
        return res.status(404).json({ success: false, message: 'No teams found for this manager.' });
      }
      teamId = teams[0]._id.toString();
    }
    
    // Verify manager manages this team
    const managesTeam = teams.some(t => t._id.toString() === teamId);
    if (!managesTeam) {
      return res.status(403).json({ success: false, message: 'Not authorized to manage this team.' });
    }

    const team = await Team.findById(teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found.' });
    }

    const leaveTypes = await LeaveType.find({ isActive: true }).lean();
    
    // Merge global defaults with team overrides
    const quotas = {};
    for (const lt of leaveTypes) {
      const code = lt.code;
      if (team.leaveQuotas && team.leaveQuotas[code] != null) {
        quotas[code] = team.leaveQuotas[code];
      } else {
        quotas[code] = lt.annualQuota;
      }
    }

    return success(res, 'Team leave quotas fetched', { quotas });
  } catch (error) {
    console.error('getTeamLeaveQuotas error:', error);
    return serverError(res, 'Failed to fetch team leave quotas', error.message);
  }
};

/**
 * Update the leave quotas for a specific team.
 */
const updateTeamLeaveQuotas = async (req, res) => {
  try {
    let teamId = req.params.teamId;
    const { SL, CL, EL, UL } = req.body;
    
    const teams = await getManagedTeams(req.user);
    if (teamId === 'primary') {
      if (!teams || teams.length === 0) {
        return res.status(404).json({ success: false, message: 'No teams found for this manager.' });
      }
      teamId = teams[0]._id.toString();
    }

    // Verify manager manages this team
    const managesTeam = teams.some(t => t._id.toString() === teamId);
    if (!managesTeam) {
      return res.status(403).json({ success: false, message: 'Not authorized to manage this team.' });
    }

    const team = await Team.findById(teamId);
    if (!team) {
      return res.status(404).json({ success: false, message: 'Team not found.' });
    }

    // Validate inputs
    const validateQuota = (val) => (typeof val === 'number' && val >= 0 ? val : null);
    
    team.leaveQuotas = {
      SL: validateQuota(SL) ?? team.leaveQuotas?.SL ?? null,
      CL: validateQuota(CL) ?? team.leaveQuotas?.CL ?? null,
      EL: validateQuota(EL) ?? team.leaveQuotas?.EL ?? null,
      UL: validateQuota(UL) ?? team.leaveQuotas?.UL ?? null,
    };

    await team.save();

    // Now update all team members' allocated balances safely
    const teamMembers = await User.find({ teamId, role: 'employee', isActive: true }).lean();
    const leaveTypes = await LeaveType.find({ isActive: true }).lean();
    const currentYear = getCurrentYear();

    for (const member of teamMembers) {
      // 1. Initialize balances safely via the standard service (creates them if missing)
      await leaveService.initializeLeaveBalances(member._id);
      
      // 2. Bulk update ONLY the allocated amounts for this year
      const bulkOps = leaveTypes.map(lt => {
        const quota = team.leaveQuotas[lt.code];
        if (quota == null) return null; // No override set for this code
        
        return {
          updateOne: {
            filter: { userId: member._id, leaveTypeId: lt._id, year: currentYear },
            // Keeps carried-forward and comp-off days; monthly-accrual types are corrected below
            update: [{ $set: { entitlement: quota, allocated: { $add: [quota, { $ifNull: ['$carriedForward', 0] }, { $ifNull: ['$extra', 0] }] } } }]
            // Do NOT use upsert here, initializeLeaveBalances already handled creation.
            // Do NOT touch 'used'.
          }
        };
      }).filter(op => op !== null);

      if (bulkOps.length > 0) {
        await LeaveBalance.bulkWrite(bulkOps);
      }
    }
    // Monthly-accrual types: bring allocated back to "earned so far" instead of the full quota
    await require('../../services/leaveRules.service').recalcAccruals();

    await writeAuditLog({
      action: 'UPDATE_TEAM_QUOTA',
      performedBy: req.user,
      targetCollection: 'teams',
      targetId: team._id,
      metadata: { team: team.name, quotas: team.leaveQuotas },
    });

    // The quota screen shows one team, so only the people who look after this team get the new numbers
    for (const id of new Set([team.leadUserId, req.user._id].filter(Boolean).map(String))) {
      emitToUser(id, 'leave:quotas_updated', { teamId: team._id, quotas: team.leaveQuotas });
    }

    return success(res, 'Team leave quotas updated successfully');
  } catch (error) {
    console.error('updateTeamLeaveQuotas error:', error);
    return serverError(res, 'Failed to update team leave quotas', error.message);
  }
};

/**
 * Get a specific member's leave balances.
 */
const getMemberLeaveBalances = async (req, res) => {
  try {
    const memberId = req.params.id;
    
    // Verify manager manages this member
    const authCheck = await verifyManagerMemberAuthority(req.user, memberId);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }

    const currentYear = getCurrentYear();
    const balances = await LeaveBalance.find({ userId: memberId, year: currentYear })
      .populate('leaveTypeId', 'name code')
      .lean();

    // Map to simple structure
    const formattedBalances = balances.map(b => ({
      code: b.leaveTypeId?.code,
      name: b.leaveTypeId?.name,
      allocated: b.allocated,
      used: b.used,
      remaining: Math.max(0, b.allocated - b.used), // Calculate virtually
    }));

    return success(res, 'Member leave balances fetched', {
      employeeId: memberId,
      balances: formattedBalances,
    });
  } catch (error) {
    console.error('getMemberLeaveBalances error:', error);
    return serverError(res, 'Failed to fetch member leave balances', error.message);
  }
};

module.exports = {
  getTeamLeaveRequests,
  handleLeaveDecision,
  getTeamLeaveQuotas,
  updateTeamLeaveQuotas,
  getMemberLeaveBalances,
};
