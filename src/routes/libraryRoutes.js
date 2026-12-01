const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const {
  claimProgress,
  addToLibrary,
  removeFromLibrary,
  getMyLibrary,
  isInLibrary,
  markVideoWatched,
  getCourseProgress,
  saveVideoProgress,
  getVideoProgress,
  getLearningProgress
} = require('../controller/libraryController');

// All routes require authentication
router.use(authMiddleware);

// Library management
router.post('/add', addToLibrary);
router.post('/remove', removeFromLibrary);
router.get('/my-library', getMyLibrary);
router.get('/check', isInLibrary);

// Progress tracking
router.post('/progress-session', claimProgress);
router.post('/mark-watched', markVideoWatched);
router.get('/progress', getCourseProgress);
router.get('/learning-progress', getLearningProgress);
router.post('/save-progress', saveVideoProgress);
router.get('/video-progress', getVideoProgress);

// Retain admission until async handlers actually settle, even on disconnect.
const {wrap}=require('../middleware/learningTraffic');
for(const layer of router.stack)if(layer.route)for(const handler of layer.route.stack)handler.handle=wrap(handler.handle);
module.exports = router;
