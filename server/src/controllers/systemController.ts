import { Request, Response } from 'express';
import { SystemService } from '../services/systemService';
import { successResponse, asyncHandler } from '../utils/response';

const systemService = new SystemService();

export const getGuide = asyncHandler(async (req: Request, res: Response) => {
  const guide = await systemService.getGuide();

  res.json(successResponse(guide));
});

export const getNotices = asyncHandler(async (req: Request, res: Response) => {
  const { area } = req.body;

  const notices = await systemService.getNotices(area);

  res.json(successResponse(notices));
});

export const getOnlineParams = asyncHandler(async (req: Request, res: Response) => {
  const params = await systemService.getOnlineParams();

  res.json(successResponse(params));
});

export const reportException = asyncHandler(async (req: Request, res: Response) => {
  const source = { ...(req.query as any), ...(req.body || {}) };
  const {
    error_type,
    error_message,
    stack_trace,
    user_id,
    device_info,
    app_version,
    apiName,
    exceptionInfo,
    requestParam
  } = source;

  const report = await systemService.reportException({
    error_type: error_type || apiName || 'legacy_exception',
    error_message: error_message || exceptionInfo || requestParam || 'Legacy client exception',
    stack_trace: stack_trace || requestParam,
    user_id: user_id || req.user?.id,
    device_info,
    app_version
  });

  res.json(successResponse(report));
});
