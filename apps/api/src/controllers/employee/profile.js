const User = require('../../models/User');
const { success, badRequest } = require('../../utils/response');
const authService = require('../../services/auth.service');
const storageService = require('../../services/storage/storageService');
const path = require('path');
const { emitToUser } = require('../../socket');

const updateProfile = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { name, phone, designation, avatarUrl } = req.body;

    const updates = {};
    if (name !== undefined) {
      if (!name || !name.trim()) {
        return badRequest(res, 'Name cannot be empty.');
      }
      updates.name = name.trim();
    }
    if (phone !== undefined) {
      updates.phone = phone ? phone.trim() : null;
    }
    if (designation !== undefined) {
      updates.designation = designation ? designation.trim() : null;
    }
    if (req.file) {
      const ext = path.extname(req.file.originalname) || '.png';
      const storageKey = `avatars/${userId}-${Date.now()}${ext}`;
      
      await storageService.uploadFile(req.file.buffer, storageKey, req.file.mimetype);
      
      const bucketName = (process.env.SUPABASE_BUCKET_NAME || 'Attendence System').replace(/^"|"$/g, '');
      const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${bucketName}/${storageKey}`;
      
      updates.avatarUrl = publicUrl;
    } else if (avatarUrl !== undefined) {
      if (avatarUrl && typeof avatarUrl === 'string') {
        if (avatarUrl.length > 7 * 1024 * 1024) {
          return badRequest(res, 'Avatar image is too large.');
        }
        
        if (avatarUrl.startsWith('data:')) {
          const parts = avatarUrl.split(',');
          const header = parts[0];
          const mimeMatch = header.match(/^data:([a-zA-Z0-9-+/.]+)(;[a-zA-Z0-9-]+=[a-zA-Z0-9-]+)*;base64$/);
          
          if (mimeMatch && parts.length === 2) {
            const mimeType = mimeMatch[1];
            const buffer = Buffer.from(parts[1], 'base64');
            const ext = mimeType.split('/')[1] || 'png';
            const storageKey = `avatars/${userId}-${Date.now()}.${ext}`;
            
            await storageService.uploadFile(buffer, storageKey, mimeType);
            
            const bucketName = (process.env.SUPABASE_BUCKET_NAME || 'Attendence System').replace(/^"|"$/g, '');
            const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${bucketName}/${storageKey}`;
            
            updates.avatarUrl = publicUrl;
          } else {
            return badRequest(res, 'Invalid image format.');
          }
        } else {
          updates.avatarUrl = avatarUrl.trim();
        }
      } else {
        updates.avatarUrl = null;
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    ).populate('teamId', 'name');

    if (!updatedUser) {
      return badRequest(res, 'User not found');
    }

    const userPayload = await authService.buildUserPayload(updatedUser);

    // Broadcast real-time profile/avatar update to all user devices & sessions
    try {
      emitToUser(userId, 'user:profile_updated', { user: userPayload });
    } catch (socketErr) {
      console.warn('Socket notification error on updateProfile:', socketErr.message);
    }

    return success(res, 'Profile updated successfully', { user: userPayload });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

module.exports = {
  updateProfile,
};
