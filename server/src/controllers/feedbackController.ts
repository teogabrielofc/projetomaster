import { Request, Response } from 'express';
import { FeedbackService } from '../services/feedbackService';
import { successResponse, errorResponse, asyncHandler } from '../utils/response';

const feedbackService = new FeedbackService();

export const insertUserFeedback = asyncHandler(async (req: Request, res: Response) => {
  const {
    app_type,
    feedback_type,
    box_id,
    nickname,
    content,
    game_version,
    product_version,
    android_version,
    device_name,
    email,
    country,
    language,
    network,
    imei,
    ip
  } = req.body;

  if (!content) {
    return res.status(400).json(errorResponse('Content is required', 400));
  }

  const feedback = await feedbackService.createFeedback(req.user.id, {
    app_type,
    feedback_type,
    box_id,
    nickname: nickname || req.user?.nickname,
    content,
    game_version,
    product_version,
    android_version,
    device_name,
    email,
    country,
    language,
    network,
    imei,
    ip
  });

  res.json(successResponse(feedback));
});

export const getFeedbackById = asyncHandler(async (req: Request, res: Response) => {
  const { feedbackId } = req.params;

  const feedback = await feedbackService.getFeedbackById(feedbackId);

  if (!feedback) {
    return res.status(404).json(errorResponse('Feedback not found', 404));
  }

  res.json(successResponse(feedback));
});

export const getFeedbacksByUser = asyncHandler(async (req: Request, res: Response) => {
  const { page = 1, pageSize = 20 } = req.query;

  const feedbacks = await feedbackService.getFeedbacksByUser(req.user.id, Number(page), Number(pageSize));

  res.json(successResponse(feedbacks));
});

export const getAllFeedbacks = asyncHandler(async (req: Request, res: Response) => {
  const { page = 1, pageSize = 20, feedback_type, app_type } = req.query;

  const feedbacks = await feedbackService.getAllFeedbacks(
    Number(page),
    Number(pageSize),
    {
      feedback_type: feedback_type as string,
      app_type: app_type as string
    }
  );

  res.json(successResponse(feedbacks));
});
