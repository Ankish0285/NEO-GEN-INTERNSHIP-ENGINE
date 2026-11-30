const express = require('express');
const router  = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getUserResumes,
  getResume,
  createResume,
  updateResume,
  deleteResume,
  duplicateResume,
  setDefaultResume,
  getVersionHistory,
  restoreVersion,
} = require('../controllers/resumeBuilderController');

router.get('/',                              protect, getUserResumes);
router.get('/:id',                           protect, getResume);
router.post('/',                             protect, createResume);
router.put('/:id',                           protect, updateResume);
router.delete('/:id',                        protect, deleteResume);
router.post('/:id/duplicate',                protect, duplicateResume);
router.patch('/:id/default',                 protect, setDefaultResume);
router.get('/:id/versions',                  protect, getVersionHistory);
router.post('/:id/restore/:versionIndex',    protect, restoreVersion);

module.exports = router;
