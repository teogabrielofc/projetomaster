import { Request, Response } from 'express';
import { ShopService } from '../services/shopService';
import { successResponse, asyncHandler } from '../utils/response';

const shopService = new ShopService();

export const getScopeList = asyncHandler(async (req: Request, res: Response) => {
  const scopes = await shopService.getScopeList();

  res.json(successResponse(scopes));
});

export const getChestList = asyncHandler(async (req: Request, res: Response) => {
  const chests = await shopService.getChestList();

  res.json(successResponse(chests));
});

export const getShopItems = asyncHandler(async (req: Request, res: Response) => {
  const { category } = req.query;

  const items = await shopService.getShopItems(category as string);

  res.json(successResponse(items));
});

export const getItem = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = req.params;

  const item = await shopService.getItem(itemId);

  if (!item) {
    return res.status(404).json({
      code: 404,
      msg: 'Item not found',
      data: null
    });
  }

  res.json(successResponse(item));
});
