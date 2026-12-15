import express from 'express';
import * as systemController from '../controllers/systemController';

const router = express.Router();

router.get('/api/guide/get.do', systemController.getGuide);
router.post('/api/notice/list.do', systemController.getNotices);
router.get('/api/onlineParam/list.do', systemController.getOnlineParams);
router.get('/api/exceptionReport/v1/exceptionReport', systemController.reportException);
router.post('/api/exceptionReport/v1/exceptionReport', systemController.reportException);

export default router;
